/**
 * Unread-messages badge for the sidebar "Messages" entry.
 *
 * Foundation stub: renders nothing (the previous hardcoded `'3'` badge is
 * gone). Props are frozen (`{ className? }`, wave-2 CONTRACTS.md addendum);
 * agent C1 fills the body with the real unread count (`GET /api/chat/unread`,
 * `totalUnread` helper).
 */

export interface NavBadgeProps {
  className?: string;
}

export function NavBadge(props: NavBadgeProps) {
  // Foundation stub: renders nothing until agent C1 wires the real unread
  // count. `props` is the frozen wave-2 interface (see CONTRACTS.md §13).
  void props;
  return null;
}
