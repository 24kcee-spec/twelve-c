import { redirect } from "next/navigation";

/**
 * Connector administration is an internal operational concern, not part of
 * the Twelve C accounting workspace. Keep a redirect for older bookmarks.
 * The optional TinyFish RBZ lookup remains available from the QPD form.
 */
export default function IntegrationsRedirectPage(): never {
  redirect("/dashboard");
}
