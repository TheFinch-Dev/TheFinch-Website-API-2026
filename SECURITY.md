# TheFinch security requirements

This document sets implementation and release requirements for TheFinch. Record which controls were verified for each change and environment.

## Authentication and authorisation

- Keep onboarding invite-only. Verify the recipient before password setup. Use expiring, single-use invite and reset tokens, invalidate replaced tokens, and protect against repeated requests and account enumeration. Store passwords through the approved auth library using a password-hashing algorithm and reviewed settings. Never store plaintext passwords.
- Keep email/password login with revocable database sessions as the product target. Preserve existing identities and direct role grants when changing providers. Use secure, HttpOnly session cookies with the intended scope in HTTPS environments. Logout and password reset revoke the appropriate server-side sessions. Verify expiry and suspension on the next protected request.
- The separate API authorises each request from verified identity and current User status, direct role/permission grants, resource ownership and action. Resolve scope from server-side records. Apply these rules to direct API access, mutations, exports, attachments and background jobs. Use an allowlisted Admin-to-API destination and encrypted transport for forwarded session credentials in staging and production. Forward only the credential required by the API, with redaction in logs. Verify CSRF protection for cookie-authenticated state changes. Restrict externally exposed paths to those needed by approved integrations.

## CRM data, caches and integrations

- Default authenticated lead, account and session responses to `Cache-Control: no-store`. Ensure application caches and proxies also respect the permission and record-ownership boundary. Keep authorization and session decisions live. A previously allowed response must never be reused after access revocation.
- Consider caching published public pages or approved aggregate reports only after defining the publication target and permission boundary, key, expiry, invalidation and tests. Keep draft previews outside public caches. The owner-approved local Blog uses one publication and noindex `/blog/*` routes. Production publication targeting, original root URL ownership and cache invalidation still require separate approval.
- Verify the configured intake source, validate payloads, apply appropriate rate limits, and enforce idempotency server-side using a stable source/form submission identifier. A valid inquiry can still create a lead when optional analytics is declined.
- Keep contact data, form text and session credentials out of analytics events and logs. Minimise vendor access. Use private storage for CRM files and verify access before download. Protect CSV imports/exports and audit sensitive access changes.

## Deployment and review evidence

- Keep secrets out of Git, client bundles, build output and logs. Use least-privilege service or database access, a private production RDS instance, separate environment credentials, HTTPS and approved ingress rules. Verify auth behavior through the actual staging proxy before production.
- Review dependency advisories against exact versions and paths, including build/CI exposure where relevant. Record remediation or explicit owner-approved handling before production. A passing build alone does not close an advisory.
- Test allowed and denied paths, owner-only denial, role change and suspension, expired or replayed tokens, wrong-account setup, password reset session revocation and cache isolation when affected. Run lint, type-check, relevant tests, both production builds and the built Admin-to-API smoke test for the release commit. Deployment remains pending when a required check fails or has not run.
- Report suspected vulnerabilities privately to the designated project owner or internal security channel. Use redacted evidence and keep sensitive findings out of public issues. The owner should confirm the reporting contact before public launch.

[OWASP authorization](https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html) · [OWASP session management](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html) · [OWASP password reset](https://cheatsheetseries.owasp.org/cheatsheets/Forgot_Password_Cheat_Sheet.html) · [MDN Cache-Control](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Cache-Control)

## Direct user authorization

Organisation, Website, Workspace, WorkspaceWebsite and Membership are removed from the active schema. Do not recreate an equivalent hierarchy. User.status is authoritative. RoleAssignment links User directly to Role, with one grant per user/role. SUPER_ADMIN keeps administration permissions only; CRM_MANAGER keeps lead read/team/create/update; SALESPERSON keeps lead read with an ownerId filter and no write permission. Other default roles have shell access only. No implicit administrator bypass. Existing actor/target/details audit records remain immutable. A future multi-customer product requires a separate approved isolation design; this single-business model must not be described as tenant-isolated.

## Blog CMS controls

Owner-approved CMS Editors edit all drafts; CMS Publishers review all and publish/unpublish/restore. Super Admin and CRM grants do not imply CMS rights. Public reads project only the immutable published snapshot. Every protected API request uses live database sessions, active status and action grants. Save/publish/restore use the existing access-change transaction lock and optimistic versions; a separate editing lock and takeover are not implemented. Slugs lock after first publication. HTML is sanitised with explicit tags/attributes/link schemes. Custom HTML is allowed only through the shared server allowlist; unsanitised HTML/JS and arbitrary media destinations are never rendered. Never expose or import the full WordPress backup, configuration, form uploads or credentials. Private snapshots, samples and source files stay outside Git. See the frontend repository's `docs/CMS_EDITOR_FIX_VERIFICATION.md` for historical import verification.

## Shared Blog design boundary — 7 December 2026

Shared design editing and publication require separate live cms.blog.design.edit and cms.blog.design.publish grants. CMS Editors retain individual-post/local-customization access; CMS Publishers retain post publication only. Super Admin has no automatic design bypass. The review account's extra design roles are explicit owner-approved assignments.

Require impact/version tokens before shared publication. Atomically derive new public snapshots from previous public revisions, never from private drafts; retain page customizations. Validate shared reference existence/kind/content type; reject nested reusable references, unsupported blocks, invalid links/media and oversized content. Ignore client-supplied materialized theme snapshots. Inherit shared visibility until locally customized. Fail closed above the bounded impact-review size.

Saved website previews require live CMS read/session/status checks and noindex/no-store. Public rendering reads immutable published snapshots. New-tab previews and local media never expose the hosting backup or filesystem paths. API routes keep the shared error boundary/redacted diagnostics; Blog body cap is 256 KiB. See the frontend repository's `docs/CMS_BUILDER_VERIFICATION.md` for historical evidence and remaining release risks.

## Public Blog ordering

Reordering changes the public listing and therefore requires cms.blog.publish, not ordinary draft edit access. Validate direction/ID/version, serialize adjacent updates with the existing access-change lock, bump affected versions and audit the action. Preserve article publication snapshots, slugs and public paths. Management list/taxonomy reads retain live session/status/action checks and no-store; filters are parameterized and lists are bounded. No new implicit administrator/CRM grant is introduced.

## Incomplete Blog drafts

Drafts may omit editorial content, including a title. The save boundary still validates bounded types/IDs, safe destinations, approved media and sanitized markup. The authenticated server creates a safe slug only for a new draft; existing slugs remain unchanged. Publication additionally validates required metadata, meaningful body content and block requirements before creating an immutable public snapshot. A failed publication leaves the draft and existing public revision intact. Preview remains private and saved-revision based; an unsaved preview explicitly saves first. See the frontend repository's `docs/CMS_COMPACT_WRITING_VERIFICATION.md` for historical editor verification.

## Blog media and scheduling

Image blocks may use validated external HTTPS URLs without the API fetching those URLs. Existing reviewed media IDs and uploaded PNG, JPEG and WebP images remain supported. Uploads use API-owned local storage by default, with live CMS permissions and a 2 MiB limit; anonymous access is allowed only when an uploaded image is referenced by a published snapshot. Draft-only uploads remain protected. The optional S3 backend writes new uploads to a configured private bucket and preserves local read fallback, using the same authorization checks. Keep S3 public access blocked and grant only the required object and list permissions. Actual bucket configuration, S3 access and full WordPress migration remain unverified.

Scheduled publication stores a private saved snapshot and rechecks the scheduling publisher's active status and permission before publication. Draft edits cancel a schedule. Trash removes the public revision pointer and cancels scheduling; Restore returns the post to draft. The API processes due schedules on startup and periodically while running. Production operation, monitoring and cutover still require review.
