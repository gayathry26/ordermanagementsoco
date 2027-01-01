#!/usr/bin/env bash
set -euo pipefail

action=${1:-}
case "$action" in
  build|migrate|bootstrap|deploy|prune) ;;
  *) printf 'Usage: %s {build|migrate|bootstrap|deploy|prune}\n' "$0" >&2; exit 2 ;;
esac

: "${PROJECT_ID:?Set the Google Cloud project ID}"
: "${REGION:?Set the Google Cloud region}"
: "${IMAGE:?Set the Artifact Registry image URI with a unique tag or digest}"

if [[ "$action" == build ]]; then
  gcloud builds submit --project "$PROJECT_ID" --region "$REGION" --tag "$IMAGE" .
  exit
fi

: "${SQL_INSTANCE:?Set the Cloud SQL connection name project:region:instance}"
: "${SQL_DATABASE:?Set the existing MySQL database name}"
service=${SERVICE_NAME:-soco-portal}
env_base="NODE_ENV=production,SOCO_DB_SOCKET=/cloudsql/$SQL_INSTANCE,SOCO_DB_NAME=$SQL_DATABASE"

if [[ "$action" == deploy || "$action" == prune ]]; then
  : "${APP_SERVICE_ACCOUNT:?Set the runtime service account email}"
  : "${APP_DB_USER:?Set the runtime MySQL username}"
  : "${APP_DB_SECRET:?Set the runtime password Secret Manager reference name:version}"
  identity=$APP_SERVICE_ACCOUNT
  env_config="$env_base,SOCO_DB_USER=$APP_DB_USER"
  secrets="SOCO_DB_PASSWORD=$APP_DB_SECRET"
else
  : "${MIGRATION_SERVICE_ACCOUNT:?Set the migration service account email}"
  : "${MIGRATION_DB_USER:?Set the migration MySQL username}"
  : "${MIGRATION_DB_SECRET:?Set the migration password Secret Manager reference name:version}"
  identity=$MIGRATION_SERVICE_ACCOUNT
  env_config="$env_base,SOCO_DB_USER=$MIGRATION_DB_USER"
  secrets="SOCO_DB_PASSWORD=$MIGRATION_DB_SECRET"
fi

case "$action" in
  migrate)
    if [[ -n "${INITIAL_ACADEMIC_YEAR:-}" ]]; then
      env_config="$env_config,SOCO_INITIAL_ACADEMIC_YEAR=$INITIAL_ACADEMIC_YEAR"
    fi
    ;;
  bootstrap)
    : "${ADMIN_USERNAME:?Set the initial admin username}"
    : "${ADMIN_EMAIL:?Set the initial admin email}"
    : "${ADMIN_PASSWORD_SECRET:?Set the initial admin Secret Manager reference name:version}"
    env_config="$env_config,SOCO_ADMIN_USER=$ADMIN_USERNAME,SOCO_ADMIN_EMAIL=$ADMIN_EMAIL"
    secrets="$secrets,SOCO_ADMIN_PASS=$ADMIN_PASSWORD_SECRET"
    ;;
  deploy)
    : "${ATTACHMENTS_BUCKET:?Set the private Cloud Storage bucket name}"
    traffic=()
    if [[ "${NO_TRAFFIC:-0}" == 1 ]]; then
      traffic=(--no-traffic --tag candidate)
    fi
    gcloud run deploy "$service" --project "$PROJECT_ID" --region "$REGION" --image "$IMAGE" \
      --service-account "$identity" --set-cloudsql-instances "$SQL_INSTANCE" \
      --set-env-vars "$env_config,SOCO_UPLOADS_BUCKET=$ATTACHMENTS_BUCKET,SOCO_DB_CONNECTION_LIMIT=4" \
      --set-secrets "$secrets" --port 8080 --execution-environment gen2 \
      --cpu 1 --memory 512Mi --timeout 60s --concurrency 8 --min 0 --max 4 \
      --startup-probe 'httpGet.path=/readyz,periodSeconds=5,timeoutSeconds=3,failureThreshold=12' \
      --liveness-probe 'httpGet.path=/healthz,periodSeconds=30,timeoutSeconds=3,failureThreshold=3' \
      --allow-unauthenticated "${traffic[@]}"
    exit
    ;;
esac

gcloud run jobs deploy "$service-$action" --project "$PROJECT_ID" --region "$REGION" --image "$IMAGE" \
  --service-account "$identity" --set-cloudsql-instances "$SQL_INSTANCE" \
  --set-env-vars "$env_config" --set-secrets "$secrets" --command node --args "database/cloud.js,$action" \
  --tasks 1 --max-retries 0 --task-timeout 5m
gcloud run jobs execute "$service-$action" --project "$PROJECT_ID" --region "$REGION" --wait
