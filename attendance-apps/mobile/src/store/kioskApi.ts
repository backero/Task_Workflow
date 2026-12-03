import {apiSlice} from './apiSlice';

export interface KioskPunchArgs {
  qr_token?: string;
  employee_code?: string;
  pin?: string;
}

export interface KioskPunchResult {
  employee_code: string;
  full_name: string;
  event_type: 'CHECK_IN' | 'CHECK_OUT';
  timestamp: string;
}

export const kioskApi = apiSlice.injectEndpoints({
  endpoints: builder => ({
    kioskPunch: builder.mutation<KioskPunchResult, KioskPunchArgs>({
      query: body => ({url: '/attendance/kiosk/punch', method: 'POST', body}),
    }),
  }),
});

export const {useKioskPunchMutation} = kioskApi;
