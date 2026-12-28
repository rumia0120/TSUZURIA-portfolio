import { createClient } from "@supabase/supabase-js";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

// Links in the confirmation and reset mails come back with their result in the URL hash.
// The client clears the hash while it signs in, so read the result before creating it.
function readMailLink(): "signup" | "recovery" | "failed" | null {
  if (typeof window === "undefined") return null;
  const hash = new URLSearchParams(window.location.hash.slice(1));
  if (hash.has("error") || hash.has("error_code")) return "failed";
  const type = hash.has("access_token") ? hash.get("type") : null;
  return type === "signup" || type === "recovery" ? type : null;
}

// Without a connection the client reports no login, but it keeps the stored one for the next try.
export function loginIsStored(): boolean {
  try {
    return Object.keys(window.localStorage).some((key) => /^sb-.+-auth-token$/.test(key));
  } catch {
    return false;
  }
}

export const mailLink = readMailLink();
// Off until the emails are sent on a schedule. The screens then say that no notice arrives.
export const turnEmailEnabled = process.env.NEXT_PUBLIC_TURN_EMAIL_ENABLED === "true";

export const supabase = url && key ? createClient(url, key) : null;
