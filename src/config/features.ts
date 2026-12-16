/**
 * Feature switches.
 *
 * DOCUMENT_UPLOADS_ENABLED gates the Aadhaar / PAN / photo uploads in the
 * pre-onboarding form. It is off until file storage is actually configured,
 * because without storage the app used to fall back to embedding the file inside
 * the Firestore record, and Firestore caps a document at 1 MiB, so real documents
 * silently failed to save.
 *
 * Turn this on once Firebase Storage (or the Supabase replacement) is live.
 */
export const DOCUMENT_UPLOADS_ENABLED = false;
