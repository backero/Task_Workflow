import type {AdvanceRequest} from '../types/models';
import {apiSlice} from './apiSlice';
import {mapAdvance} from '../api/nodeAdapters';

interface NodeMyAdvancesResponse {
  advances: Parameters<typeof mapAdvance>[0][];
}

interface NodeRequestAdvanceResponse {
  advance: Parameters<typeof mapAdvance>[0];
}

export interface RequestAdvanceArgs {
  amount: number;
  reason: string;
}

export const advancesApi = apiSlice.injectEndpoints({
  endpoints: builder => ({
    getMyAdvances: builder.query<AdvanceRequest[], void>({
      query: () => ({url: '/advances/me'}),
      transformResponse: (res: NodeMyAdvancesResponse) => res.advances.map(mapAdvance),
      providesTags: ['Advance'],
    }),
    requestAdvance: builder.mutation<AdvanceRequest, RequestAdvanceArgs>({
      query: body => ({url: '/advances/me', method: 'POST', body}),
      transformResponse: (res: NodeRequestAdvanceResponse) => mapAdvance(res.advance),
      invalidatesTags: ['Advance'],
    }),
  }),
});

export const {useGetMyAdvancesQuery, useRequestAdvanceMutation} = advancesApi;
