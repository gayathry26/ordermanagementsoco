# SoCo workflow test plan

## Run the automated checks

- `npm test` validates admission date input and checks that the portal's JavaScript is loaded in order and parses.
- `npm run test:integration` starts the real Node.js server against a randomly named schema on a local MySQL or MariaDB instance. It loads only synthetic demo data and removes the schema it created when the suite finishes.
- Set `SOCO_TEST_DB_USER` and `SOCO_TEST_DB_PASSWORD` for a dedicated local database. Use `SOCO_TEST_DB_SOCKET` with MySQL 8.4 to exercise the same connection type as Cloud Run. For a local MariaDB TCP fixture, set `SOCO_TEST_DB_PORT`; the test runner connects to `127.0.0.1`. The account needs permission to create and drop scratch schemas and to create, grant privileges to, and drop a scratch SQL user.

The integration suite also runs the production migration and administrator bootstrap twice on an empty schema, then checks sign-in and sign-out across two production-mode app processes sharing that database.

## Critical scenarios

| ID | Scenario | Expected result |
| --- | --- | --- |
| ADM-01 | Add a student with an actual admission date. Filter by their school, class, and the same start and end date. | Exactly the matching admission appears. Older records with unknown dates remain in the roster. |
| ADM-02 | Enter a future date or a calendar date that does not exist. | The portal rejects the input and creates no dated admission. |
| TC-01 | Record that a student left or received a TC. | Active strength decreases by one. The roster keeps the student, leaving date and optional TC number. New top-ups for that student are rejected. |
| TC-02 | Enter a leaving date earlier than a known actual admission. | The portal rejects the contradictory dates. See QA-01. |
| TOP-01 | Create two identical top-ups with the same request key. Try the same key with a different quantity. | The first two requests return one order. Changed input returns a conflict. The due date is 30 calendar days from order creation. |
| TOP-02 | Deliver one of three pieces. Try to enter zero or four as the total delivered. | The order shows one delivered and two pending. The portal rejects a lower total and quantities above the order. |
| TOP-03 | Compare an incomplete top-up due today and one overdue since yesterday. Complete the older order. | Only the older incomplete order is overdue. A fully delivered order leaves the overdue list. |
| ALT-01 | File an alteration for a product delivered four, ten, and eleven calendar days ago. | Day 4 is accepted and marked Good. Day 10 is accepted. Day 11 is rejected. |
| ALT-02 | Leave a Fitting Issue unresolved for five days, then resolve it. | The open case is overdue and the completed case shows the five-day resolution time separately from the reporting indicator. |
| ACCESS-01 | Log in as a uniform coordinator and view their school, then try a school outside their assignment. | Roster, orders, measurements, deliveries, top-ups, and alterations are visible only for the assigned school. |
| ACCESS-02 | Have an admin remove a KAM's issue-view permission while leaving the school assignment active. | The KAM cannot see the issue list or discover eligible alteration items for that school. See QA-02. |

## Browser acceptance checklist

Use a demo or staging account. The automated integration suite uses HTTP and does not click through a browser.

1. In **Roster & Admissions**, switch school and class twice, filter a single date, and confirm the totals and rows reflect the selected filters. Open an admission date dialog, cancel it, then save a valid date and refresh.
2. In **Top-up Orders**, change school while the student lookup is loading. Confirm the final dropdowns belong to the selected school. Search for an inactive student and confirm they cannot be ordered for.
3. Submit a top-up on a slow connection and retry the same form after a timeout. Confirm one order is shown. Test leaving the page and refreshing separately. Confirm the operator can find the first order before attempting a fresh submission.
4. Save one item from a multi-item top-up as partially delivered. Compare the list, delivery view, filter result, and page after reload. Verify the pending quantity is legible on mobile.
5. In **Alterations**, check both admin and coordinator views. Verify the Good reporting badge, the resolution deadline, the overdue state, and the completed turnaround are visibly distinct.
6. Open the portal as a uniform coordinator. Use navigation and direct school filters to check school isolation. Have an admin deactivate the account and verify the signed-in session loses access.
7. Restart or replace a staging app instance while a user is signed in. Check the user remains signed in at the next request. The current process-local session store is a deployment blocker documented in the production architecture review.

## Open user-visible defects

| ID | Severity | Effect |
| --- | --- | --- |
| QA-01 | Fixed | Withdrawal validation rejects a leaving date before a student's known actual admission date. |
| QA-02 | Fixed | KAM issue-view permissions now cover eligible items and dashboard issue data for each assigned school. |

Both fixes have required regression checks against synthetic data.
