# Deploy SoCo on Google Cloud Run

SoCo runs as one Node.js service backed by Cloud SQL for MySQL. Browsers sign in to the portal through HTTPS. Cloud SQL stores school data and sessions. Cloud Storage holds issue photos in a private bucket, and the app checks school permissions on every download.

## Provision Google Cloud resources

Use separate staging and production environments. Choose one region for Cloud Run, Cloud SQL, Artifact Registry, and the attachment bucket when possible.

1. Enable Cloud Run, Cloud Build, Artifact Registry, Cloud SQL Admin, Secret Manager, and Cloud Storage. Create a Docker repository in Artifact Registry.
2. Create a Cloud SQL **MySQL 8.4** instance and an empty database such as `soco_portal`. For production, configure automated backups and point-in-time recovery. Choose regional HA according to your outage requirements. The deployment helper uses Cloud Run's built-in Cloud SQL connection, with a Unix socket at `/cloudsql/PROJECT:REGION:INSTANCE`. Use the documented network path for this connector. This setup can use the instance's public address without adding a public database IP allowlist or exposing its password. [Cloud Run to Cloud SQL](https://docs.cloud.google.com/sql/docs/mysql/connect-run) · [Cloud SQL HA](https://docs.cloud.google.com/sql/docs/mysql/high-availability)
3. Create separate MySQL users for the app and migrations. The application needs `SELECT, INSERT, UPDATE, DELETE` on the application schema. The migration user needs those privileges plus `CREATE, ALTER, INDEX, REFERENCES` on that schema. Create a different Secret Manager password secret for each. Use the actual host restriction and authentication configuration appropriate to the Cloud SQL users.
4. Create two Cloud Run service accounts, one for the app and another for jobs. Each gets `roles/cloudsql.client`. Grant Secret Manager Secret Accessor only for the secrets each account uses. Give the app account `roles/storage.objectUser` on the attachment bucket, with uniform bucket-level access and public access prevention enabled. The migration job has no attachment permissions. The deploying identity also needs permissions to build and push artifacts, deploy Cloud Run resources, and act as the named service accounts. [Cloud Run secrets](https://docs.cloud.google.com/run/docs/configuring/services/secrets) · [Cloud Storage access control](https://docs.cloud.google.com/storage/docs/access-control)
5. Put the initial SoCo administrator password in a separate secret. This secret is used only by the bootstrap job. Production initialization leaves the school and uniform catalog empty. Configure schools and products from the portal or import existing records.

## Run from Google Cloud Shell

Set the variables for the target project. Use immutable image tags and pin Secret Manager references to explicit versions.

```bash
export PROJECT_ID='your-project'
export REGION='your-region'
export SERVICE_NAME='soco-portal'
export IMAGE="$REGION-docker.pkg.dev/$PROJECT_ID/soco/portal:release-001"
export SQL_INSTANCE="$PROJECT_ID:$REGION:soco-sql"
export SQL_DATABASE='soco_portal'
export APP_SERVICE_ACCOUNT="soco-app@$PROJECT_ID.iam.gserviceaccount.com"
export MIGRATION_SERVICE_ACCOUNT="soco-migrations@$PROJECT_ID.iam.gserviceaccount.com"
export APP_DB_USER='soco_app'
export MIGRATION_DB_USER='soco_migrations'
export APP_DB_SECRET='soco-app-db-password:1'
export MIGRATION_DB_SECRET='soco-migration-db-password:1'
export INITIAL_ACADEMIC_YEAR='2027-2028'
export ADMIN_USERNAME='your-admin-username'
export ADMIN_EMAIL='your-admin@example.com'
export ADMIN_PASSWORD_SECRET='soco-initial-admin-password:1'
export ATTACHMENTS_BUCKET='your-private-soco-bucket'

bash deploy/cloud-run.sh build
bash deploy/cloud-run.sh migrate
bash deploy/cloud-run.sh bootstrap
bash deploy/cloud-run.sh deploy
```

The migration requires a pre-created database and records the schema version. The optional `INITIAL_ACADEMIC_YEAR` is required only when no current year exists. It follows the portal's existing April–March calendar. Bootstrap creates a first administrator only when an admin account does not already exist. The web service checks the schema version and uses database credentials with no DDL permissions. The helper publishes the login page over HTTPS because the portal performs its own authentication.

For a subsequent release, pass `NO_TRAFFIC=1` when deploying and smoke-test the tagged candidate before routing traffic to it. Keep migrations compatible with the previous revision if you need to roll back. [Cloud Run rollout and rollback](https://docs.cloud.google.com/run/docs/rollouts-rollbacks-traffic-migration)

## Verify staging and operate

- Check `/healthz` and `/readyz`. Test login, a roster change, a top-up retry, an alteration, and an authorized attachment upload and download. Verify that a user from another school cannot open the same attachment link.
- Run `npm test` and the local database test setup in [workflow testing](workflow-testing.md). The suite includes production migration and bootstrap checks and verifies shared sessions across two processes.
- Existing deployments should back up SQL and issue photos before the migration. Import matching attachment filenames into the bucket under `issue-attachments/` before users switch to the cloud service. Keep the database's stored `/uploads/issues/<filename>` values. Reconcile legacy enrollment and delivery records separately.
- Use `bash deploy/cloud-run.sh prune` to create and run the expired-session and login-attempt cleanup job. For regular use, schedule that job and alert on failed executions. Apply separate retention policies to logs and attachments.
- The helper starts with request-based billing, zero minimum instances, a four-instance ceiling, concurrency of eight, and four SQL pool connections per instance. Cloud SQL is billed separately and continues to run when Cloud Run scales to zero. Allow database connection headroom for overlapping revisions and jobs, then tune from staging query plans and load tests. [Cloud Run pricing](https://cloud.google.com/run/pricing) · [Cloud SQL pricing](https://cloud.google.com/sql/pricing)
- Before onboarding schools, test a backup restore, confirm MySQL 8.4 compatibility and attachment IAM on real staging resources, and measure peak roster, dashboard, and report traffic. For a live pilot, track Cloud Run error rates, MySQL connection usage, and database storage. See the [production architecture review](production-architecture.md) for longer-term work.
