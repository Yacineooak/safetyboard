# API problem types

Every error response from the SafetyBoard API is an [RFC 9457](https://www.rfc-editor.org/rfc/rfc9457)
problem document, served as `application/problem+json`:

```json
{
  "type": "https://github.com/Yacineooak/safetyboard/blob/main/docs/api/problems.md#validation-error",
  "title": "Request validation failed",
  "status": 400,
  "detail": "The request did not pass validation. See errors for each failed field.",
  "instance": "/api/v1/sites",
  "request_id": "6f1d1c8e-3b0e-4c47-9d0b-1f7a2f0c9e21",
  "errors": [
    {
      "detail": "Too small: expected string to have >=3 characters",
      "pointer": "#/name",
      "location": "body"
    }
  ]
}
```

- **`type`** is the stable identifier. Clients switch on it, never on `title` or `detail`. Each type links to its section below.
- **`instance`** is the request path, without the query string.
- **`request_id`** matches the `X-Request-Id` response header and the API's log lines for that request. Quote it when reporting a problem. Callers may send their own `X-Request-Id` (1–128 characters from `A-Z a-z 0-9 . _ -`); anything else is replaced with a UUID.
- **`detail`** never contains internal error messages, stack traces or infrastructure details.

The schema is published as `ProblemDetails` in the OpenAPI document and as `problemDetailsSchema` in
`@safetyboard/shared`.

## validation-error

`400`. One or more request fields failed their schema. `errors` lists every failure, each with:

- a JSON Pointer ([RFC 6901](https://www.rfc-editor.org/rfc/rfc6901)) into the request part;
- `location`, which is `body`, `query` or `path`.

Unknown properties are rejected rather than ignored.

## malformed-request

`400`. The request body is not valid JSON.

## bad-request

`400`. The request was rejected for a reason not covered by a more specific type, for example a malformed `Idempotency-Key` header.

## unauthorized

`401`. The route needs a bearer access token (`Authorization: Bearer <token>`), and none was sent, or the token is not valid for this API. Tokens are read from that header only, never from a query string or a cookie.

The response carries an [RFC 6750](https://www.rfc-editor.org/rfc/rfc6750#section-3) challenge:

- no token: `WWW-Authenticate: Bearer realm="safetyboard"`;
- an invalid token: `Bearer realm="safetyboard", error="invalid_token", error_description="..."`.

`detail` says whether the token has expired, is not valid yet, or is otherwise not valid for this API. The precise reason, such as a wrong audience, issuer, signature or tenant claim, is logged with the request id and not returned.

## forbidden

`403`. The caller is authenticated, but their roles do not grant the action in the role matrix ([ADR-0005](../adr/0005-api-authentication-and-authorization.md)). It is also the answer for conditional permissions that fail on the resource, for example a reporter editing someone else's incident, and for a valid token whose user has no profile in the tenant (`Your account has no profile in this tenant.`).

## not-found

`404`. No resource exists at this path, or it belongs to another tenant: both answers are identical, so ids of other tenants reveal nothing.

## method-not-allowed

`405`. The path exists but does not support this HTTP method.

## conflict

`409`. The request conflicts with the current state of the resource:

- a stale `version`: someone changed the incident or action since you read it. Reload it and apply your change again;
- a duplicate, such as a site name already used in your tenant (names compare case-insensitively);
- a row still in use, such as a site that has incidents;
- a closed incident, whose fields and corrective actions are read-only until an admin reopens it;
- a final corrective action: `done` and `cancelled` actions cannot change status.

## invalid-transition

`409`. The incident workflow has no such move from the current status, or the incident cannot close yet because corrective actions are still open. `allowed_transitions` lists the statuses the caller may move the incident to instead, possibly none:

```json
{
  "type": "https://github.com/Yacineooak/safetyboard/blob/main/docs/api/problems.md#invalid-transition",
  "title": "Workflow transition not allowed",
  "status": 409,
  "detail": "An incident that is reported cannot move to closed.",
  "allowed_transitions": ["investigating"],
  "instance": "/api/v1/incidents/3f1c8a0e-9a8f-4c2b-b0b1-2f6b9a7d1e55/transitions",
  "request_id": "6f1d1c8e-3b0e-4c47-9d0b-1f7a2f0c9e21"
}
```

The workflow is `reported → investigating → corrective_action → closed`, plus `closed → reopened → investigating` for admins ([ADR-0006](../adr/0006-domain-api.md)). A move the caller's roles do not allow on this incident is `403 forbidden` instead.

## payload-too-large

`413`. The request body exceeds its limit: `BODY_LIMIT` (100 kB by default) for JSON, 10 MiB for an attachment.

## unsupported-media-type

`415`. The request body uses an unsupported content encoding or character set, or an uploaded file is not a PNG, JPEG or PDF. The type is judged by the file's content, never by its declared type, and a name whose extension contradicts the content (`invoice.pdf` that is a PNG) is refused too ([ADR-0007](../adr/0007-attachments-and-exports.md)).

## unprocessable-content

`422`. The request is well-formed but cannot be applied:

- an `Idempotency-Key` reused with a different body, or by another user;
- a reference to a row that does not exist in your tenant, such as a `site_id`, `assigned_to` or `owner_id`. `errors` points at the field. Rows of other tenants are reported exactly like missing ones.

## rate-limited

`429`. The client exceeded its request budget. `Retry-After` gives the number of seconds to wait.

## internal-error

`500`. An unexpected server error. The details are in the server logs under the response's `request_id`.

## service-unavailable

`503`. A dependency the request needs is unavailable. For `GET /api/v1/health/ready`, `checks`
lists the state of each dependency (`redis`, `postgres`). The API refuses requests instead of
degrading silently:

- when the shared rate-limit store is down, so requests never go through unthrottled;
- when no database connection or transaction can be obtained for a request, so nothing runs
  outside its tenant transaction;
- when object storage cannot be reached (`File storage is temporarily unavailable.`): nothing is recorded for an upload that could not be stored;
- when the job queue cannot be reached (`Exports are temporarily unavailable.`): an export that could not be queued is not recorded either, and the request can be retried;
- when the token issuer's signing keys (JWKS) cannot be fetched, so no token can be verified.
  The `detail` is "Authentication is temporarily unavailable." The token may be valid, so
  clients should retry rather than sign the user out.
