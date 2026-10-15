/**
 * Centralized route definitions
 * Single source of truth for all application routes
 */

export const routes = {
  // Auth
  login: '/login',

  // Main feed tabs
  forYou: '/for-you',
  following: '/following',
  live: '/live',

  // Discover
  discover: '/discover',

  // Social
  friends: '/friends',
  messages: '/messages',
  notifications: '/notifications',

  // Profile
  profile: '/profile',
  profileDetail: (userId: string) => `/profile/${userId}`,

  // Upload
  upload: '/upload',

  // Settings
  settings: '/settings',

  // Admin
  admin: '/admin',

  // Default redirect
  home: '/for-you',
} as const;

export type RouteKey = keyof typeof routes;

export function getRoute(key: RouteKey, ...params: string[]): string {
  const route = routes[key];
  if (typeof route === 'function') {
    return route(params[0] ?? '');
  }
  return route;
}

/**
 * Navigation items for sidebar
 */
export const navigationItems = [
  { key: 'forYou', label: 'For You', icon: 'play_circle', feedTab: 'foryou' as const },
  { key: 'following', label: 'Following', icon: 'group', feedTab: 'following' as const },
  { key: 'live', label: 'Live', icon: 'sensors', live: true },
  { key: 'discover', label: 'Discover', icon: 'explore' },
  { key: 'friends', label: 'Friends', icon: 'person_pin_circle' },
  { key: 'messages', label: 'Messages', icon: 'chat_bubble', badge: '3' },
  { key: 'notifications', label: 'Notifications', icon: 'notifications' },
] as const;

export type NavigationItem = typeof navigationItems[number];

/**
 * Bottom navigation tabs (mobile)
 */
export type BottomNavTab = 'discover' | 'forYou' | 'upload' | 'friends' | 'profile';