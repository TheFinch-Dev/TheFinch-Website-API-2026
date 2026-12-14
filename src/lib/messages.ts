import { blogMessages } from "../features/blog-posts/messages.ts";
export const messages = {
  originDenied: "Request origin denied.",
  imageUploadInvalid: "Choose a valid PNG, JPEG or WebP image up to 2 MB.",
  imageGalleryFull: "The local gallery is full. Contact your administrator.",
  requestFailed: "The request failed. Please try again.",
  unavailable: "The API is unavailable. Please try again.",
  validation: "Check the highlighted fields.",
  notFound: "The requested record was not found.",
  method: "Method not allowed.",
  conflict: "This record changed. Reload it before continuing.",
  duplicate: "This record already exists.",
  saved: "Saved successfully.",
  routeNotFound: "Not found.",
  signInRequired: "Please sign in.",
  inactiveAccount: "Your account does not have active access.",
  permissionDenied: "You do not have permission for this action.",
  invalidStatusFilter: "Choose a valid status filter.",
  invalidSort: "Choose a valid sort column.",
  userNotFound: "User not found.",
  invitationNotFound: "Invitation not found.",
  auditEventNotFound: "Audit event not found.",
  roleNotFound: "Role not found.",
  roleAlreadyExists: "A role with this key already exists.",
  roleInUse: "Reassign users and resolve pending invitations before deleting this role.",
  systemRoleProtected: "System roles cannot be deleted.",
  superAdminPermissionRequired: "Super Admin must retain administrator access.",
  userRoleRequired: "A user must retain at least one role.",
  bootstrapCompleted:
    "Bootstrap already completed. Use the existing administrator.",
  ownerSetupCompleted: "Owner setup is already complete.",
  ownerInvitationMissing: "No matching pending owner invitation.",
  userAlreadyExists: "This user already exists. Manage their existing access.",
  invitationPending:
    "A pending invitation already exists. Resend or revoke it.",
  pendingInvitationNotFound: "Pending invitation not found.",
  invalidInvitation: "Invalid invitation.",
  invitationUnavailable:
    "This invitation is invalid, expired or already used. Ask your administrator to resend it.",
  invitationExpired: "This invitation is expired, revoked or already used.",
  accountSuspended: "This account is suspended.",
  invitationRecipientMismatch:
    "Sign in with the verified email address that received this invitation.",
  invitationRequiresSignIn:
    "Sign in to your existing account. An invitation cannot replace its password.",
  accessAlreadyExists:
    "Access already exists. Ask an administrator to manage your account.",
  lastAdminRequired:
    "The last active Super Admin cannot be suspended or demoted.",
  jsonRequired: "JSON is required.",
  requestTooLarge: "Request is too large.",
  invalidJson: "Invalid JSON.",
  teamAccessRequired: "Team and unassigned leads require team access.",
  leadNotFound: "Lead not found.",
  leadAccessDenied: "Lead access denied.",
  submissionConflict:
    "This submission ID was already used for different inquiry data.",
  leadVersionConflict:
    "This lead changed since you opened it. Reload the lead before saving again.",
  rateLimitExceeded: "Too many requests. Please try again later.",
  ...blogMessages,
} as const;
