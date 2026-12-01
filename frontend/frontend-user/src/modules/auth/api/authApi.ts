import { familyApi } from "@/modules/family/api/familyApi";
import { endpoints } from "@/shared/constants/endpoints";
import type { AuthSession, User } from "@/types";

function normalizeApiOrigin(value?: string) {
  return (value || "http://localhost:3000").replace(/\/api\/?$/, "");
}

const API_BASE_URL = normalizeApiOrigin(import.meta.env.VITE_API_BASE_URL);
const ACCESS_TOKEN_KEY = "nateat.token";
const REFRESH_TOKEN_KEY = "nateat.refreshToken";
// Legacy offline-mode session; apiClient prefers it over the real token, so never leave a stale one behind.
const LEGACY_SESSION_KEY = "nateat.session";

type AuthResponse = {
  message?: string;
  accessToken?: string;
  refreshToken?: string;
  user?: User;
};

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}${path}`, {
      ...options,
      headers: {
        "Content-Type": "application/json",
        ...(options.headers ?? {}),
      },
    });
  } catch {
    // Network failure (backend down / CORS): surface a Vietnamese message instead of "Failed to fetch".
    const error = new Error("Không thể kết nối tới máy chủ.") as Error & { status?: number };
    error.status = 0;
    throw error;
  }

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(data.message || "Không thể kết nối tới máy chủ.") as Error & { status?: number };
    error.status = response.status;
    throw error;
  }

  return data as T;
}

function authedRequest<T>(path: string, options: RequestInit = {}): Promise<T> {
  const token = localStorage.getItem(ACCESS_TOKEN_KEY);
  return request<T>(path, {
    ...options,
    headers: {
      ...(options.headers ?? {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
  });
}

function saveSession(accessToken: string, refreshToken?: string) {
  localStorage.removeItem(LEGACY_SESSION_KEY);
  localStorage.setItem(ACCESS_TOKEN_KEY, accessToken);
  if (refreshToken) localStorage.setItem(REFRESH_TOKEN_KEY, refreshToken);
}

function clearSession() {
  localStorage.removeItem(LEGACY_SESSION_KEY);
  localStorage.removeItem(ACCESS_TOKEN_KEY);
  localStorage.removeItem(REFRESH_TOKEN_KEY);
}

export const authApi = {
  endpoint: endpoints.auth,
  async login(payload: { email: string; password: string; remember?: boolean }): Promise<AuthSession> {
    const data = await request<AuthResponse>(endpoints.auth.login, {
      method: "POST",
      body: JSON.stringify({ email: payload.email, password: payload.password }),
    });

    if (!data.accessToken || !data.user) throw new Error("Đăng nhập thất bại.");
    saveSession(data.accessToken, data.refreshToken);
    if (payload.remember) localStorage.setItem("nateat.remembered_email", payload.email);
    else localStorage.removeItem("nateat.remembered_email");

    const family = await familyApi.me().catch(() => null);
    return { token: data.accessToken, refreshToken: data.refreshToken, user: data.user, family };
  },
  async register(payload: { full_name: string; email: string; password: string; phone?: string }): Promise<AuthSession> {
    const data = await request<AuthResponse>(endpoints.auth.register, {
      method: "POST",
      body: JSON.stringify({
        full_name: payload.full_name,
        email: payload.email,
        password: payload.password,
        phone: payload.phone?.trim() || undefined,
      }),
    });

    if (!data.user) throw new Error("Đăng ký thất bại.");
    return { token: "", user: data.user, family: null };
  },
  async refreshAccessToken(): Promise<string | null> {
    const refreshToken = localStorage.getItem(REFRESH_TOKEN_KEY);
    if (!refreshToken) return null;
    try {
      const data = await request<AuthResponse>(endpoints.auth.refresh, {
        method: "POST",
        body: JSON.stringify({ refreshToken }),
      });
      if (!data.accessToken) return null;
      localStorage.setItem(ACCESS_TOKEN_KEY, data.accessToken);
      return data.accessToken;
    } catch {
      return null;
    }
  },
  async current(): Promise<AuthSession | null> {
    let token = localStorage.getItem(ACCESS_TOKEN_KEY);
    // A "mock-token-…" left by the old offline frontend is not a real login:
    // drop it so the user is sent to the login page instead of a ghost account.
    if (token?.startsWith("mock-")) {
      clearSession();
      return null;
    }
    if (!token) return null;

    let data: { user: User };
    try {
      data = await request<{ user: User }>(endpoints.auth.profile, {
        method: "GET",
        headers: { Authorization: `Bearer ${token}` },
      });
    } catch (error) {
      // Only a 401 means the access token expired; for network/server errors keep the
      // stored session so a backend restart doesn't log the user out.
      if ((error as { status?: number }).status !== 401) throw error;
      // Access token likely expired — try to refresh with the 7-day refresh token.
      const newToken = await this.refreshAccessToken();
      if (!newToken) {
        clearSession();
        return null;
      }
      token = newToken;
      data = await request<{ user: User }>(endpoints.auth.profile, {
        method: "GET",
        headers: { Authorization: `Bearer ${token}` },
      });
    }

    const family = await familyApi.me().catch(() => null);
    return { token, refreshToken: localStorage.getItem(REFRESH_TOKEN_KEY) ?? undefined, user: data.user, family };
  },
  async logout() {
    const refreshToken = localStorage.getItem(REFRESH_TOKEN_KEY);
    if (refreshToken) {
      await request(endpoints.auth.logout, {
        method: "POST",
        body: JSON.stringify({ refreshToken }),
      }).catch(() => undefined);
    }
    clearSession();
  },
  async updateProfile(
    _user_id: string,
    payload: Partial<Pick<User, "full_name" | "email" | "phone" | "avatar_url">>
  ): Promise<User> {
    const data = await authedRequest<{ message?: string; user?: User }>(endpoints.auth.updateProfile, {
      method: "POST",
      body: JSON.stringify(payload),
    });

    if (!data.user) throw new Error(data.message || "Cập nhật hồ sơ thất bại.");
    return data.user;
  },
  async changePassword(_user_id: string, payload: { old_password: string; new_password: string }) {
    return authedRequest<{ message: string }>(endpoints.auth.changePassword, {
      method: "POST",
      body: JSON.stringify({ oldPassword: payload.old_password, newPassword: payload.new_password }),
    });
  },
  async forgotPassword(email: string) {
    return request<{ message: string }>(endpoints.auth.forgotPassword, {
      method: "POST",
      body: JSON.stringify({ email }),
    });
  },
  async resetPassword(token: string, newPassword: string) {
    return request<{ message: string }>(endpoints.auth.resetPassword, {
      method: "POST",
      body: JSON.stringify({ token, newPassword }),
    });
  },
};
