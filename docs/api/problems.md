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

`400`. The request was rejected for a reason not covered by a more specific type.

## unauthorized

`401`. The route needs a bearer access token (`Authorization: Bearer <token>`), and none was sent, or the token is not valid for this API. Tokens are read from that header only, never from a query string or a cookie.

The response carries an [RFC 6750](https://www.rfc-editor.org/rfc/rfc6750#section-3) challenge:

- no token: `WWW-Authenticate: Bearer realm="safetyboard"`;
- an invalid token: `Bearer realm="safetyboard", error="invalid_token", error_description="..."`.

`detail` says whether the token has expired, is not valid yet, or is otherwise not valid for this API. The precise reason, such as a wrong audience, issuer, signature or tenant claim, is logged with the request id and not returned.

## forbidden

`403`. The caller is authenticated, but their roles do not grant the action in the role matrix ([ADR-0005](../adr/0005-api-authentication-and-authorization.md)). It is also the answer for conditional permissions that fail on the resource, for example a reporter editing someone else's incident.

## not-found

`404`. No resource exists at this path, or it is not visible to the caller's tenant.

## method-not-allowed

`405`. The path exists but does not support this HTTP method.

## conflict

`409`. The request conflicts with the current state of the resource, for example a stale `version`.

## payload-too-large

`413`. The request body exceeds the configured limit (`BODY_LIMIT`, 100 kB by default).

## unsupported-media-type

`415`. The request body uses an unsupported content encoding or character set.

## unprocessable-content

`422`. The request is well-formed but cannot be applied, for example an idempotency key reused with a different body.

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
- when the token issuer's signing keys (JWKS) cannot be fetched, so no token can be verified.
  The `detail` is "Authentication is temporarily unavailable." The token may be valid, so
  clients should retry rather than sign the user out.
