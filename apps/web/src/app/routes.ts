import { managementRoles, type Role } from './access';

export const paths = {
  workspace: '/workspace',
  shop: '/shop',
  dashboard: '/dashboard',
  pos: '/pos',
  posRecovery: '/pos/recovery',
  orders: '/orders',
  kitchen: '/kitchen',
  menu: '/menu',
  menuCategories: '/menu/categories',
  menuUnits: '/menu/units',
  sales: '/sales',
  receipts: '/receipts',
  refunds: '/refunds',
  login: '/login',
  register: '/register',
  verifyEmail: '/verify-email',
  forgotPassword: '/forgot-password',
  resetPassword: '/reset-password',
  security: '/security',
  account: '/account',
  setup: '/setup',
  settings: '/settings',
  diningTables: '/settings/tables',
  storefrontSettings: '/settings/storefront',
  paymentSettings: '/settings/payments',
  help: '/help',
  merchants: '/merchants',
  merchantPricing: '/merchants/pricing',
  faq: '/faq',
  forbidden: '/403',
  notFound: '/404',
} as const;

export const diningTablesSetupPath = `${paths.setup}?${new URLSearchParams({
  returnTo: paths.diningTables,
})}`;

interface NavigationDestination {
  to: string;
  label: string;
}

export interface NavigationItem extends NavigationDestination {
  icon: 'dashboard' | 'pos' | 'auth' | 'help';
  permission?: string;
  roles?: Role[];
  submenu?: { label: string; destinations: NavigationDestination[] };
}

const managementItems: NavigationItem[] = [
  { to: paths.dashboard, label: 'ภาพรวม', icon: 'dashboard' },
  {
    to: paths.orders,
    label: 'ออเดอร์และคิว',
    icon: 'pos',
    permission: 'online_orders.read',
  },
  {
    to: paths.kitchen,
    label: 'หน้าจอคิวอาหาร',
    icon: 'pos',
    permission: 'online_orders.read',
  },
  {
    to: paths.menu,
    label: 'เมนูอาหาร',
    icon: 'dashboard',
    permission: 'catalog.read',
    submenu: {
      label: 'จัดการเมนู',
      destinations: [
        { to: paths.menuCategories, label: 'หมวดหมู่' },
      ],
    },
  },
  {
    to: paths.diningTables,
    label: 'โต๊ะและ QR',
    icon: 'dashboard',
    permission: 'organization.update',
  },
  {
    to: paths.sales,
    label: 'ยอดขาย',
    icon: 'dashboard',
    permission: 'sales.read',
  },
  {
    to: paths.receipts,
    label: 'ใบเสร็จ',
    icon: 'dashboard',
    permission: 'receipts.read',
  },
  {
    to: paths.refunds,
    label: 'คืนเงิน',
    icon: 'dashboard',
    permission: 'refunds.read',
  },
  { to: paths.help, label: 'คู่มือ', icon: 'help' },
];

export const navigation: NavigationItem[] = managementItems.map((item) => ({
  ...item,
  roles: managementRoles,
}));

export const accountNavigation: NavigationItem[] = [
  { to: paths.workspace, label: 'เข้าพื้นที่ทำงาน', icon: 'dashboard' },
  { to: paths.help, label: 'คู่มือ', icon: 'help' },
];

export interface NavigationGroup {
  id: string;
  label: string;
  paths: string[];
}

export const navigationGroups: NavigationGroup[] = [
  {
    id: 'operations',
    label: 'การขายและหน้าร้าน',
    paths: [paths.orders, paths.kitchen],
  },
  {
    id: 'management',
    label: 'จัดการร้าน',
    paths: [
      paths.menu,
      paths.diningTables,
      paths.sales,
      paths.receipts,
      paths.refunds,
    ],
  },
  {
    id: 'settings',
    label: 'ตั้งค่าระบบ',
    paths: [],
  },
];
