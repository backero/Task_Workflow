import type {PayrollRecord} from '../types/models';
import {apiSlice} from './apiSlice';
import {mapPayrollRecord} from '../api/nodeAdapters';

interface NodeMyPayrollResponse {
  records: Parameters<typeof mapPayrollRecord>[0][];
}

export const payrollApi = apiSlice.injectEndpoints({
  endpoints: builder => ({
    getMyPayroll: builder.query<PayrollRecord[], void>({
      query: () => ({url: '/payroll/records/me'}),
      transformResponse: (res: NodeMyPayrollResponse) => res.records.map(mapPayrollRecord),
      providesTags: ['Payroll'],
    }),
  }),
});

export const {useGetMyPayrollQuery} = payrollApi;
