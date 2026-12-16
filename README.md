# REST Mail Service

A small REST API for organizing a mailbox. Create folders, save outgoing mail to Sent, move messages, and mark them read without losing state when you restart. Sending is simulated; it does not deliver email.

## Run it

Requires Node 24+.
```sh
npm ci
npm test
npm start
```

```sh
curl http://127.0.0.1:4317/mailboxes
curl -i http://127.0.0.1:4317/messages -H 'Content-Type: application/json' \
  -d '{"recipient":"demo@example.test","subject":"Demo","body":"Hello from local mail"}'
curl http://127.0.0.1:4317/messages?mailbox=sent
```

The Express layer validates JSON before using parameterized SQLite queries. Mailbox references are enforced by the database, and all writes are single atomic statements. Responses are sorted newest first (ID breaks ties). Moving to Trash is a normal update; DELETE permanently removes one message. Set DB_FILE to use a different SQLite file. The integration suite tests the HTTP boundary and restarts the server on the same on-disk database to prove persistence.

This is a local single-user demo, not a public mail server; it has no authentication, delivery, pagination, or multi-user isolation. The interesting part was getting the API and database to agree on which mailbox a message belongs to, even after restarting the service.

See [OpenAPI contract](openapi.json) for request and response shapes.
