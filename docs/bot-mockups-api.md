# Bot design mockup uploads

A live SEO Ops bot key can reserve private uploads for a task in its organization, then create a staff-only design approval draft or add a version. Staff review the result while signed in. The upload flow never sends the approval, issues a client or guest review link, or notifies the client.

Send `Authorization: Bearer <bot-key>` and `Content-Type: application/json` to the two SEO Ops routes. The bot key is issued by SEO Ops. Use the signed URL itself as the credential for each Storage PUT.

## Reserve files

`POST /api/bots/mockups`

| Field | Required | Meaning |
| --- | --- | --- |
| `idempotencyKey` | Yes | 8–200 characters. Start with a letter or digit. Use letters, digits, `:`, `_`, `.`, or `-`. |
| `taskId` | Yes | UUID of a task with a client in the key's organization. |
| `clientId` | No | UUID. When present, it must match the task's client. |
| `approvalId` | No | UUID of an unarchived design mockup approval for this task and client. Omit to create a new draft. |
| `files` | Yes | List of `{kind, contentType, size}` entries. Include exactly one `html` with `text/html`. Optionally include one `desktop_png` and one `mobile_png`, each with `image/png`. Each size is an integer from 1 through 20,971,520 bytes. |
| `title` | No | Draft title, 1–200 characters after trimming. Defaults to `Design mockup` at completion. Revisions keep the existing approval title. |
| `docUrl` | No | HTTPS spec URL, up to 2,048 characters. |

**200** returns the upload ID and one entry per file. Object keys live in the private `design-mockups` bucket under `<organizationId>/<uploadId>/`. The Storage signature is in the URL query. Supabase signed upload URLs are valid for two hours from issuance.

```json
{
  "ok": true,
  "uploadId": "<upload UUID>",
  "uploads": [
    {
      "kind": "html",
      "objectKey": "<organization UUID>/<upload UUID>/<file UUID>.html",
      "signedUrl": "https://<storage-host>/storage/v1/object/upload/sign/design-mockups/...?token=...",
      "method": "PUT",
      "headers": {"Content-Type": "text/html", "x-upsert": "false"}
    }
  ]
}
```

Save the reservation response before uploading. The same bot key must reserve and complete the upload. A reserve retry with the same body uses the same object keys and requests new signatures. PUT each file as raw bytes to its full signed URL with the returned headers. Files are write-once. If a PUT response is lost, complete with the saved object key to check whether the object arrived. Use a fresh reservation to replace a file already stored with incorrect metadata.

## Complete the upload

`POST /api/bots/mockups/complete`

| Field | Required | Meaning |
| --- | --- | --- |
| `idempotencyKey` | Yes | Same format as reserve. Use a different key for complete. Keys are scoped to the bot key and shared with its timer and task operations. |
| `taskId` | Yes | Same task UUID used to reserve. |
| `clientId`, `approvalId` | No | Same client and approval as the reservation. Both can be omitted because the reservation identifies the target. |
| `uploadId` | No | UUID returned by reserve. If omitted, the server derives it from the HTML object key. |
| `files` | Yes | Exactly the reserved files as `{kind, objectKey}` entries, including any PNGs. Each stored object must match the reserved type and byte size. |
| `title`, `docUrl` | No | If provided, override the reservation values. A revision uses the spec URL for that version and keeps the approval title. |

**200** returns the saved draft and the immutable version IDs. The two relative paths require a staff session.

```json
{
  "ok": true,
  "approvalId": "<approval UUID>",
  "itemId": "<item UUID>",
  "versionId": "<version UUID>",
  "versionNo": 1,
  "viewerUrl": "/approvals/<approval UUID>/mockup",
  "reviewUrl": "/approvals/<approval UUID>"
}
```

Retry the same complete body with the same key to get the original response, even after a newer version is posted. Keep the file list in the same order when retrying. A successful complete consumes its reservation. If staff or another upload posts a newer version between reserve and complete, reserve again against the current approval before retrying the revision.

## Errors

Errors from SEO Ops include `{code, error}`. Storage PUT errors come from Supabase Storage.

| Status | Codes | Meaning |
| --- | --- | --- |
| 400 | `invalid_request`, `invalid_upload` | Invalid JSON, fields, manifest, object key, or stored metadata. A missing stored file also returns `invalid_upload`. |
| 401 | `missing_api_key`, `invalid_api_key` | Bot bearer missing, unknown, revoked, or the wrong credential type. |
| 403 | `forbidden` | Restricted field, bot key used outside its allowed routes, or the approvals actor lacks permission in the key's organization. |
| 404 | `task_not_found`, `not_found`, `upload_not_found` | The task, client, approval or upload reservation does not match. |
| 409 | `idempotency_conflict`, `idempotency_in_progress` | Key already used with another body, or the same operation is still running. |
| 409 | `archived`, `conflict`, `upload_completed`, `actor_not_found` | Approval archived, version advanced since reserve, reservation already used, or the configured approvals actor could not be resolved. |
| 503 | `unavailable` | Storage signing or a backend operation failed. Retry with the same key and body. |

## curl example

Set `BASE_URL` to your SEO Ops instance and `KEY_FILE` to the path of a local file holding the issued bot key. Set `TASK_ID` to the task UUID and `HTML_FILE` to the file to upload. The example uses Bash and `jq`. Choose fresh operation keys for each new upload and reuse those values if a request needs a retry. For a revision, set `APPROVAL_ID` before running the steps. To add screenshots, set `DESKTOP_FILE` and/or `MOBILE_FILE`.

```bash
reserve_key='homepage-mockup-01-reserve'
complete_key='homepage-mockup-01-complete'

size_of() { wc -c < "$1" | tr -d '[:space:]'; }
files=$(jq -nc --argjson size "$(size_of "$HTML_FILE")" \
  '[{kind:"html",contentType:"text/html",size:$size}]')
if [ -n "${DESKTOP_FILE:-}" ]; then
  files=$(jq -c --argjson size "$(size_of "$DESKTOP_FILE")" \
    '. + [{kind:"desktop_png",contentType:"image/png",size:$size}]' <<< "$files")
fi
if [ -n "${MOBILE_FILE:-}" ]; then
  files=$(jq -c --argjson size "$(size_of "$MOBILE_FILE")" \
    '. + [{kind:"mobile_png",contentType:"image/png",size:$size}]' <<< "$files")
fi

reserve_body=$(jq -nc --arg key "$reserve_key" --arg task "$TASK_ID" \
  --arg approval "${APPROVAL_ID:-}" --argjson files "$files" \
  '{idempotencyKey:$key,taskId:$task,files:$files} +
   (if $approval == "" then {} else {approvalId:$approval} end)')
reservation=$(curl --fail-with-body --silent --show-error \
  --request POST "$BASE_URL/api/bots/mockups" \
  -H "Authorization: Bearer $(cat "$KEY_FILE")" \
  -H 'Content-Type: application/json' --data-binary "$reserve_body") || exit 1

while IFS= read -r upload; do
  case "$(jq -r '.kind' <<< "$upload")" in
    html) file=$HTML_FILE ;;
    desktop_png) file=$DESKTOP_FILE ;;
    mobile_png) file=$MOBILE_FILE ;;
  esac
  curl --fail-with-body --silent --show-error \
    --request PUT "$(jq -r '.signedUrl' <<< "$upload")" \
    -H "Content-Type: $(jq -r '.headers["Content-Type"]' <<< "$upload")" \
    -H 'x-upsert: false' --data-binary "@$file" || exit 1
done < <(jq -c '.uploads[]' <<< "$reservation")

complete_body=$(jq -c --arg key "$complete_key" --arg task "$TASK_ID" \
  '{idempotencyKey:$key,taskId:$task,uploadId,files:[.uploads[] | {kind,objectKey}]}' \
  <<< "$reservation")
curl --fail-with-body --silent --show-error \
  --request POST "$BASE_URL/api/bots/mockups/complete" \
  -H "Authorization: Bearer $(cat "$KEY_FILE")" \
  -H 'Content-Type: application/json' --data-binary "$complete_body"
```
