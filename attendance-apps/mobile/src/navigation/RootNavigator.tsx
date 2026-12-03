import {createBottomTabNavigator} from '@react-navigation/bottom-tabs';
import {NavigationContainer} from '@react-navigation/native';
import {createNativeStackNavigator} from '@react-navigation/native-stack';
import {LayoutDashboard, History, CalendarDays, MapPin, UserRound, Users, QrCode, Wallet, HandCoins} from 'lucide-react-native';
import React from 'react';
import BootSplash from 'react-native-bootsplash';

import {hasAccess} from '../auth/permissions';
import {useAuth} from '../auth/useAuth';
import AttendanceHistoryScreen from '../screens/AttendanceHistoryScreen';
import DashboardScreen from '../screens/DashboardScreen';
import FieldSessionScreen from '../screens/FieldSessionScreen';
import HolidaysScreen from '../screens/HolidaysScreen';
import KioskModeScreen from '../screens/KioskModeScreen';
import LoginScreen from '../screens/LoginScreen';
import MyAdvancesScreen from '../screens/MyAdvancesScreen';
import MyPayrollScreen from '../screens/MyPayrollScreen';
import ProfileScreen from '../screens/ProfileScreen';
import TeamDashboardScreen from '../screens/TeamDashboardScreen';
import {useGetMyEmployeeProfileQuery} from '../store/employeesApi';
import {useGetCurrentUserQuery} from '../store/userApi';
import {neutral, primary, surface} from '../theme/palette';
import { Pressable } from 'react-native';

const AuthStack = createNativeStackNavigator();
const AppTabs = createBottomTabNavigator();

const tabBarScreenOptions = {
  headerStyle: {backgroundColor: surface},
  headerTintColor: primary.base,
  headerShadowVisible: false,
  tabBarStyle: {borderTopColor: neutral[200]},
  tabBarActiveTintColor: primary.base,
  tabBarInactiveTintColor: neutral[400],
    tabBarButton: (props: any) => (
    <Pressable
      {...props}
      android_ripple={{color: 'transparent'}}
    />
  ),
};

type TabIconProps = {color: string; size: number};

function DashboardIcon(props: TabIconProps): React.JSX.Element {
  return <LayoutDashboard {...props} />;
}

function HistoryIcon(props: TabIconProps): React.JSX.Element {
  return <History {...props} />;
}

function ProfileIcon(props: TabIconProps): React.JSX.Element {
  return <UserRound {...props} />;
}

function FieldSessionIcon(props: TabIconProps): React.JSX.Element {
  return <MapPin {...props} />;
}

function HolidaysIcon(props: TabIconProps): React.JSX.Element {
  return <CalendarDays {...props} />;
}

function TeamIcon(props: TabIconProps): React.JSX.Element {
  return <Users {...props} />;
}

function KioskIcon(props: TabIconProps): React.JSX.Element {
  return <QrCode {...props} />;
}

function PayrollIcon(props: TabIconProps): React.JSX.Element {
  return <Wallet {...props} />;
}

function AdvancesIcon(props: TabIconProps): React.JSX.Element {
  return <HandCoins {...props} />;
}

function AppTabNavigator(): React.JSX.Element {
  // Mirrors apps/employee-web's Layout.tsx: the Field Session tab only
  // appears for FIELD-category employees. `skip` never applies here since
  // the tabs only render once authenticated, so a profile always exists to
  // fetch (or the "no employee profile linked" screen simply never shows a
  // Field Session tab, which is correct either way).
  const {data: employee} = useGetMyEmployeeProfileQuery();
  const isFieldEmployee = employee?.category === 'FIELD';
  // Admin-only tabs (same attendance:read gate as the web's Attendance
  // Board) — a non-admin employee simply never sees this tab, rather than
  // seeing it and hitting a 403 on open.
  const {data: currentUser} = useGetCurrentUserQuery();
  const canViewTeam = hasAccess(currentUser?.role, currentUser?.permissions, 'attendance:read');
  // Kiosk Mode punches attendance for OTHER employees from one shared phone —
  // gated the same as managing biometric devices (device:manage), since it's
  // the same kind of elevated, device-level trust, not a personal-use tab.
  const canUseKiosk = hasAccess(currentUser?.role, currentUser?.permissions, 'device:manage');

  return (
    <AppTabs.Navigator screenOptions={tabBarScreenOptions}>
      <AppTabs.Screen
        name="Dashboard"
        component={DashboardScreen}
        options={{tabBarIcon: DashboardIcon, animation: 'shift', headerShown: false}}
      />
      {canViewTeam ? (
        <AppTabs.Screen
          name="Team"
          component={TeamDashboardScreen}
          options={{title: 'Team', tabBarIcon: TeamIcon, animation: 'shift', headerShown: false}}
        />
      ) : null}
      <AppTabs.Screen
        name="History"
        component={AttendanceHistoryScreen}
        options={{
          title: 'Attendance History',
          tabBarIcon: HistoryIcon,
          animation: 'shift',
          headerShown: false,
        }}
      />
      <AppTabs.Screen
        name="Holidays"
        component={HolidaysScreen}
        options={{title: 'Holidays', tabBarIcon: HolidaysIcon, animation: 'shift', headerShown: false}}
      />
      <AppTabs.Screen
        name="Payroll"
        component={MyPayrollScreen}
        options={{title: 'Payroll', tabBarIcon: PayrollIcon, animation: 'shift', headerShown: false}}
      />
      <AppTabs.Screen
        name="Advances"
        component={MyAdvancesScreen}
        options={{title: 'Advances', tabBarIcon: AdvancesIcon, animation: 'shift', headerShown: false}}
      />
      {canUseKiosk ? (
        <AppTabs.Screen
          name="Kiosk"
          component={KioskModeScreen}
          options={{title: 'Kiosk', tabBarIcon: KioskIcon, animation: 'shift', headerShown: false}}
        />
      ) : null}
      {isFieldEmployee ? (
        <AppTabs.Screen
          name="FieldSession"
          component={FieldSessionScreen}
          options={{title: 'Field Session', tabBarIcon: FieldSessionIcon, animation: 'shift', headerShown: false}}
        />
      ) : null}
      <AppTabs.Screen
        name="Profile"
        component={ProfileScreen}
        options={{tabBarIcon: ProfileIcon, animation: 'shift', headerShown: false}}
      />
    </AppTabs.Navigator>
  );
}

export default function RootNavigator(): React.JSX.Element {
  const {isAuthenticated} = useAuth();

  return (
    <NavigationContainer
      onReady={() => {
        BootSplash.hide({fade: true});
      }}>
      {isAuthenticated ? (
        <AppTabNavigator />
      ) : (
        <AuthStack.Navigator screenOptions={{headerShown: false}}>
          <AuthStack.Screen name="Login" component={LoginScreen} />
        </AuthStack.Navigator>
      )}
    </NavigationContainer>
  );
}
