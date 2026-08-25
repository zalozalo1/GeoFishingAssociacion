export type UserStatus = "pending" | "active" | "suspended" | "rejected";

export type AdminAction = "approve" | "reject" | "suspend" | "reactivate";

export interface AdminUser {
  id: string;
  name: string;
  email: string;
  status: UserStatus;
  role: "user" | "admin";
  email_verified?: boolean;
  created_at: string;
  updated_at?: string | null;
}

export interface UserListResponse {
  items: AdminUser[];
  total: number;
}

export interface DashboardStats {
  pending_users: number;
  active_users: number;
  suspended_users: number;
  rejected_users: number;
  total_users: number;
}

export interface AdminSpot {
  id: string;
  name: string;
  latitude: number;
  longitude: number;
  version: number;
  created_by_user_id: string | null;
  merged_into_id: string | null;
  created_at: string;
  updated_at: string;
  trip_count: number;
}

export interface AdminSpotListResponse {
  items: AdminSpot[];
  total: number;
  limit: number;
  offset: number;
}

export interface ApiErrorBody {
  detail?: string;
  message?: string;
}
