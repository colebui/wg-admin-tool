# SCIM 2.0 API

Base URL: `<APP_URL>/scim/v2` · Auth: `Authorization: Bearer <token>` (create one in
**Settings → SCIM provisioning**, owners only) · Content type: `application/scim+json`.

Implements the parts of [RFC 7643](https://www.rfc-editor.org/rfc/rfc7643) and
[RFC 7644](https://www.rfc-editor.org/rfc/rfc7644) that Microsoft Entra ID's provisioning
service uses. Code: [`src/lib/scim/`](../src/lib/scim).

## Endpoints

| Method | Path | Notes |
|---|---|---|
| GET | `/ServiceProviderConfig` | patch ✓, filter ✓ (max 200), bulk ✗, sort ✗, etag ✗ |
| GET | `/ResourceTypes`, `/Schemas` | User and Group |
| GET | `/Users?filter=&startIndex=&count=` | ListResponse, 1-based `startIndex`, `count` ≤ 200 |
| POST | `/Users` | 201 + `Location`; 409 `uniqueness` if `userName` exists (case-insensitive) |
| GET | `/Users/{id}` | 404 for unknown or malformed ids |
| PUT | `/Users/{id}` | Full replace |
| PATCH | `/Users/{id}` | `add` / `replace` / `remove`, with or without `path` |
| DELETE | `/Users/{id}` | 204; sessions and group memberships go with it |
| GET | `/Groups?filter=&excludedAttributes=members` | |
| POST | `/Groups` | 201; unknown member ids are ignored |
| GET | `/Groups/{id}` | |
| PUT | `/Groups/{id}` | Replaces name and members |
| PATCH | `/Groups/{id}` | 204; add/remove/replace members, rename |
| DELETE | `/Groups/{id}` | 204 |

### Filters

`attr op "value"` clauses joined by `and`. Operators: `eq`, `ne`, `co`, `sw`, `ew`, `pr`.
String comparisons are case-insensitive. Filterable attributes:

- Users: `id`, `userName`, `externalId`, `displayName`, `name.givenName`, `name.familyName`, `emails.value`, `active`
- Groups: `id`, `displayName`, `externalId`

Anything else (`or`, parentheses, other attributes) returns `400 invalidFilter`.

### User attributes stored

`userName` (required), `externalId`, `active`, `displayName`, `title`, `name.givenName`,
`name.familyName`, primary/work `emails[].value`. `groups` is read-only. Unknown attributes
in a PATCH are ignored and recorded under `details.ignored` in the audit entry.

### Behavior worth knowing

- **Deactivation is immediate.** Setting `active` to false deletes all of the admin's sessions in
  the same transaction. A deactivated or role-less admin is also rejected on their next request.
- **Both Entra PATCH dialects work:** `{"op":"Replace","path":"active","value":"False"}` (legacy)
  and `{"op":"replace","value":{"active":false}}` (with `?aadOptscim062020`).
- **Group membership drives roles.** Groups carry no role until an owner maps one in the
  console; membership changes take effect on the member's next request.
- **Every write is audited** (`scim.user.create|update|deactivate|reactivate|delete`,
  `scim.group.create|update|replace|delete`) in the same transaction as the change.
- **Demo personas** (seeded `source = 'demo'`) are hidden from SCIM.

## Examples

```bash
BASE=http://localhost:3000/scim/v2
TOKEN=scim_...   # from Settings, or printed by `npm run db:seed`
H=(-H "Authorization: Bearer $TOKEN" -H "Content-Type: application/scim+json")

# Is this user already provisioned?
curl -s "${H[@]}" "$BASE/Users?filter=userName%20eq%20%22ada%40contoso.com%22"

# Create
curl -s "${H[@]}" -X POST "$BASE/Users" -d '{
  "schemas": ["urn:ietf:params:scim:schemas:core:2.0:User"],
  "userName": "ada@contoso.com", "externalId": "8c1f...", "active": true,
  "displayName": "Ada Lovelace", "name": {"givenName": "Ada", "familyName": "Lovelace"},
  "emails": [{"value": "ada@contoso.com", "type": "work", "primary": true}]
}'

# Deactivate (Entra style)
curl -s "${H[@]}" -X PATCH "$BASE/Users/<id>" -d '{
  "schemas": ["urn:ietf:params:scim:api:messages:2.0:PatchOp"],
  "Operations": [{"op": "Replace", "path": "active", "value": "False"}]
}'

# Add a member to a group
curl -s "${H[@]}" -X PATCH "$BASE/Groups/<groupId>" -d '{
  "schemas": ["urn:ietf:params:scim:api:messages:2.0:PatchOp"],
  "Operations": [{"op": "Add", "path": "members", "value": [{"value": "<userId>"}]}]
}'

# Remove a member
curl -s "${H[@]}" -X PATCH "$BASE/Groups/<groupId>" -d '{
  "Operations": [{"op": "Remove", "path": "members[value eq \"<userId>\"]"}]
}'
```

Errors use the SCIM error schema:

```json
{ "schemas": ["urn:ietf:params:scim:api:messages:2.0:Error"], "status": "409", "scimType": "uniqueness", "detail": "userName ada@contoso.com already exists" }
```

## Tests

`tests/scim.test.ts` runs the full Entra flow against a real Postgres: lookup → create →
PATCH (both dialects) → deactivate (sessions killed) → PUT → pagination → group membership
→ role mapping → delete, plus auth and error cases.
