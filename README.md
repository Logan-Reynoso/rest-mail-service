# REST Mail Service

A small API for moving messages between folders and keeping them there after a restart. Sending saves a copy to Sent; it doesn't deliver email.

## Run it

From this repo, use Node 24 or newer.
```sh
npm ci
npm start
```

In another terminal:

```sh
curl http://127.0.0.1:4317/mailboxes
curl -i http://127.0.0.1:4317/messages -H 'Content-Type: application/json' \
  -d '{"recipient":"demo@example.test","subject":"Demo","body":"Hello from local mail"}'
curl http://127.0.0.1:4317/messages?mailbox=sent
```

## What I checked

Run npm test. The HTTP tests verify that a duplicate mailbox gets a 409, an invalid write leaves state unchanged, and messages survive a server restart. They also check exercised success responses against the documented OpenAPI paths.

Express validates input before SQLite writes. Moving a message to Trash is reversible; DELETE removes it. Use DB_FILE to choose a different SQLite file.

This is a local single-user demo, not a public mail server; it has no authentication, delivery, pagination, or multi-user isolation. The interesting part was getting the API and database to agree on which mailbox a message belongs to, even after restarting the service.

See [OpenAPI contract](openapi.json) for request and response shapes.
