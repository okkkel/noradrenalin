export interface VisitorTotals {
  pageViews: number;
  uniqueVisitors: number;
  loggedInVisitors: number;
  pageViewsToday: number;
  uniqueVisitorsToday: number;
  loggedInVisitorsToday: number;
  onlineNow: number;
  loggedInOnline: number;
}

export interface DailyVisitors {
  date: string;
  pageViews: number;
  uniqueVisitors: number;
  loggedInVisitors: number;
}

export interface HourlyVisitors {
  hour: number;
  pageViews: number;
}

export interface CountryVisitors {
  country: string;
  pageViews: number;
  uniqueVisitors: number;
}

export interface PathVisitors {
  path: string;
  pageViews: number;
}

export interface ReferrerVisitors {
  host: string;
  pageViews: number;
}

export interface ActiveVisitor {
  id: string;
  name: string;
  username: string | null;
  avatarUrl: string | null;
  country: string | null;
  lastSeenAt: string;
  pageViews: number;
  online: boolean;
}

export interface VisitorStats {
  rangeDays: number;
  generatedAt: string;
  totals: VisitorTotals;
  daily: DailyVisitors[];
  hourly: HourlyVisitors[];
  countries: CountryVisitors[];
  paths: PathVisitors[];
  referrers: ReferrerVisitors[];
  recentUsers: ActiveVisitor[];
}
