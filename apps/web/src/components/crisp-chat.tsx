import { useEffect } from 'react';
import { useLocation } from 'react-router';
import { Crisp } from 'crisp-sdk-web';
import { useAuth } from '@/lib/auth-context';

const CRISP_WEBSITE_ID = import.meta.env.VITE_CRISP_WEBSITE_ID;

/**
 * Dashboard routes where the Crisp floating button should be hidden.
 * The widget is already scoped to the authed shell (mounted inside
 * DashboardLayout), so this list is empty today — keep it as the seam
 * for hiding the launcher on focused surfaces (e.g. a future full-screen
 * composer) without touching the mount point.
 */
const HIDDEN_ROUTES: readonly string[] = [];

/**
 * Loads the Crisp support-chat widget and identifies the signed-in
 * founder. Mounted inside DashboardLayout so the widget only appears on
 * the authenticated dashboard (never on the public demo). No-ops when
 * `VITE_CRISP_WEBSITE_ID` is unset, so local/dev builds stay quiet.
 */
export function CrispChat() {
  const { founder } = useAuth();
  const { pathname } = useLocation();

  useEffect(() => {
    if (!CRISP_WEBSITE_ID) return;
    Crisp.configure(CRISP_WEBSITE_ID);
  }, []);

  // Show/hide the Crisp button based on the current route.
  useEffect(() => {
    if (!CRISP_WEBSITE_ID || !Crisp.isCrispInjected()) return;
    const shouldHide = HIDDEN_ROUTES.some((r) => pathname.startsWith(r));
    if (shouldHide) {
      Crisp.chat.hide();
    } else {
      Crisp.chat.show();
    }
  }, [pathname]);

  // Identify the founder so conversations are tied to their account.
  useEffect(() => {
    if (!CRISP_WEBSITE_ID || !Crisp.isCrispInjected()) return;

    if (founder) {
      Crisp.user.setEmail(founder.email);
      if (founder.name) {
        Crisp.user.setNickname(founder.name);
      }
    } else {
      Crisp.session.reset();
    }
  }, [founder]);

  return null;
}

/** Programmatically open the Crisp chat widget. */
export function openCrispChat() {
  if (CRISP_WEBSITE_ID && Crisp.isCrispInjected()) {
    Crisp.chat.open();
  }
}
