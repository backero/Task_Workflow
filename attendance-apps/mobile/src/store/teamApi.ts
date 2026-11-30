import type {TeamAttendanceRow} from '../types/models';
import {apiSlice} from './apiSlice';
import {mapTeamAttendanceRow} from '../api/nodeAdapters';

interface NodeTeamTodayResponse {
  data: Parameters<typeof mapTeamAttendanceRow>[0][];
}

export const teamApi = apiSlice.injectEndpoints({
  endpoints: builder => ({
    // limit: 200 mirrors backero-frontend's own convention for "effectively
    // all employees" list calls — this endpoint's default limit (20) is
    // sized for the web's paginated table, not a full team-at-a-glance view.
    getTeamToday: builder.query<TeamAttendanceRow[], void>({
      query: () => ({url: '/attendance/today', params: {limit: 200}}),
      transformResponse: (res: NodeTeamTodayResponse) => res.data.map(mapTeamAttendanceRow),
      providesTags: ['Attendance'],
    }),
  }),
});

export const {useGetTeamTodayQuery} = teamApi;
