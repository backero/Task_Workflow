import {apiSlice} from './apiSlice';

export interface CurrentUser {
  id: string;
  role: string;
  permissions: string[];
}

interface NodeMeResponse {
  user: {_id: string; role: string; permissions?: string[]};
}

// Used for tab-level permission gating (see auth/permissions.ts) — not
// stored in authSlice since it's only needed once a tab bar actually
// renders (same lazy-fetch pattern as useGetMyEmployeeProfileQuery).
export const userApi = apiSlice.injectEndpoints({
  endpoints: builder => ({
    getCurrentUser: builder.query<CurrentUser, void>({
      query: () => ({url: '/auth/me'}),
      transformResponse: (res: NodeMeResponse) => ({
        id: res.user._id,
        role: res.user.role,
        permissions: res.user.permissions ?? [],
      }),
    }),
  }),
});

export const {useGetCurrentUserQuery} = userApi;
