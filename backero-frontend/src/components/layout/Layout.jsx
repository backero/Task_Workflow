import React, { useState } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import Sidebar from './Sidebar';
import Header from './Header';
import MobileNav from './MobileNav';
import HelpDrawer from '../help/HelpDrawer';
import GlobalTimerWidget from '../tasks/GlobalTimerWidget';

function getZone(pathname) {
  if (pathname === '/' || pathname.startsWith('/dashboard')) return 'zone-dashboard';
  if (pathname.startsWith('/crm'))                           return 'zone-crm';
  if (pathname.startsWith('/finance'))                       return 'zone-finance';
  if (pathname.startsWith('/inventory'))                     return 'zone-inventory';
  if (pathname.startsWith('/departments/rnd'))               return 'zone-production';
  if (pathname.startsWith('/production'))                    return 'zone-production';
  if (pathname.startsWith('/departments/hr'))                return 'zone-hr';
  if (pathname.startsWith('/departments/marketing'))         return 'zone-marketing';
  if (pathname.startsWith('/departments/marketplace'))       return 'zone-marketplace';
  if (pathname.startsWith('/departments/sales'))             return 'zone-sales';
  if (pathname.startsWith('/departments/operations'))        return 'zone-operations';
  if (pathname.startsWith('/departments'))                   return 'zone-production';
  if (pathname.startsWith('/workflow') || pathname.startsWith('/tasks')) return 'zone-tasks';
  if (pathname.startsWith('/management'))                    return 'zone-management';
  if (pathname.startsWith('/settings'))                      return 'zone-settings';
  if (pathname.startsWith('/documents'))                     return 'zone-settings';
  return 'zone-dashboard';
}

const SIDER_COLLAPSED_WIDTH = 72;
const SIDER_EXPANDED_WIDTH = 240;

export default function Layout() {
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [sidebarHovered, setSidebarHovered] = useState(false);
  const [sidebarPinned, setSidebarPinned] = useState(false);
  const location = useLocation();
  const zone = getZone(location.pathname);

  const sidebarWidth = (sidebarHovered || sidebarPinned) ? SIDER_EXPANDED_WIDTH : SIDER_COLLAPSED_WIDTH;

  return (
    <div className={`h-screen overflow-hidden bg-page ${zone}`}>
      {/* Desktop Sidebar — responsive sidebar that pushes content */}
      <aside
        className="hidden lg:block flex-shrink-0 relative"
        onMouseEnter={() => setSidebarHovered(true)}
        onMouseLeave={() => setSidebarPinned || setSidebarHovered(false)}
        style={{ width: sidebarWidth, transition: 'width 0.3s cubic-bezier(0.4, 0, 0.2, 1)' }}
      >
        <Sidebar variant="desktop" onPinChange={setSidebarPinned} />
      </aside>

      {/* Mobile Sidebar Overlay */}
      {mobileSidebarOpen && (
        <div className="fixed inset-0 z-50 lg:hidden">
          <div className="absolute inset-0 bg-slate-900/70 backdrop-blur-sm" onClick={() => setMobileSidebarOpen(false)} />
          <aside className="relative flex flex-col w-64 h-full shadow-2xl">
            <Sidebar variant="mobile" onNavigate={() => setMobileSidebarOpen(false)} onClose={() => setMobileSidebarOpen(false)} />
          </aside>
        </div>
      )}

      {/* Main content — responsive margin that shifts with sidebar */}
      <div className="flex flex-col h-full overflow-hidden" style={{ marginInlineStart: sidebarWidth, transition: 'margin-inline-start 0.3s cubic-bezier(0.4, 0, 0.2, 1)' }}>
        <Header onMobileMenuToggle={() => setMobileSidebarOpen(true)} />
        <main className="flex-1 overflow-y-auto p-4 lg:p-6 pb-20 lg:pb-6" style={{ background: '#f5f5f5' }}>
          <div className="w-full animate-page">
            <Outlet />
          </div>
        </main>
      </div>
      <MobileNav onMenuOpen={() => setMobileSidebarOpen(true)} />
      <HelpDrawer />
      <GlobalTimerWidget />
    </div>
  );
}
