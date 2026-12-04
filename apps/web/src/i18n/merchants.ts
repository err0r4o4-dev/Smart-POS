import { defineMessages } from './defineMessages';

export const merchants = defineMessages({
  th: {
    backToHome: 'กลับหน้าแรก',
    heroBadge: 'สำหรับร้านอาหาร · VELOPOS',
    heroTitle: 'สมัครเปิดร้านอาหารกับ VELOPOS',
    heroDescription:
      'เชื่อมต่อระบบขายหน้าร้าน คิวครัวแบบเรียลไทม์ QR สั่งอาหารที่โต๊ะ และหน้าร้านออนไลน์ไว้ในระบบเดียว',
    heroHighlightsAria: 'ความสามารถหลักสำหรับร้านค้า',
    highlightPos: 'POS หน้าร้าน & เปิดกะ',
    highlightKitchen: 'คิวครัวรับเฉพาะออเดอร์ที่ชำระแล้ว',
    highlightQr: 'QR สั่งอาหารประจำโต๊ะ',
    highlightShop: 'หน้าร้านออนไลน์รับออเดอร์',
    gatewayRegionLabel: 'สถานะการสมัครร้านค้า',
    gatewayChecking: 'กำลังตรวจสอบสถานะบัญชี…',
    gatewayCheckFailed: 'ไม่สามารถตรวจสอบสถานะร้านค้าได้ในขณะนี้',
    gatewayReadyTitle: 'เริ่มต้นเปิดร้านของคุณ',
    gatewayReadyLead:
      'เปิดร้านและตั้งค่าได้ด้วยตัวเอง พร้อมเริ่มจัดการร้านทันทีหลังยืนยันบัญชี',
    gatewaySignUp: 'สมัครบัญชีเพื่อเปิดร้าน',
    gatewaySignIn: 'เข้าสู่ระบบด้วยบัญชีที่มีอยู่เพื่อเปิดร้าน',
    gatewayAnonymousNote:
      'ต้องยืนยันอีเมลและเปิดความปลอดภัย 2 ชั้นก่อนสร้างร้านค้า',
    gatewayVerifyTag: 'รอยืนยันอีเมล',
    gatewayVerifyTitle: 'ยืนยันอีเมลก่อนสร้างร้านค้า',
    gatewayVerifyBody:
      'บัญชีของคุณลงชื่อเข้าใช้แล้ว กรุณายืนยันอีเมลให้เรียบร้อยก่อนเริ่มตั้งค่าร้านอาหาร',
    gatewayVerifyAction: 'ยืนยันอีเมลเพื่อดำเนินการต่อ',
    gatewayHasStoreTag: 'มีร้านค้าอยู่แล้ว',
    gatewayHasStoreTitle: 'บัญชีนี้เป็นเจ้าของร้านค้าอยู่แล้ว',
    gatewayHasStoreBody:
      'สามารถเข้าพื้นที่จัดการร้านเพื่อดูแลเมนู ออเดอร์ คิวครัว และตั้งค่าหน้าร้านออนไลน์ได้ทันที',
    gatewayManageStore: 'เข้าจัดการร้านค้า',
    gatewayExploreShops: 'ดูหน้าร้านออนไลน์',
    gatewayDisabledTag: 'จำกัดการสร้างร้าน',
    gatewayDisabledTitle: 'ระบบนี้ไม่เปิดให้สร้างร้านเพิ่ม',
    gatewayDisabledBody:
      'สภาพแวดล้อมปัจจุบันทำงานในโหมดร้านเดียว จึงไม่สามารถสร้างร้านค้าใหม่จากบัญชีทั่วไปได้',
    gatewayHelpLink: 'ดูคู่มือการใช้งาน',
    gatewayChecklistTitle: 'ความพร้อมก่อนตั้งค่าร้าน',
    checkAccountLabel: 'บัญชีและยืนยันอีเมล',
    checkAccountDone: 'ยืนยันอีเมลเรียบร้อยแล้ว',
    checkMfaLabel: 'ความปลอดภัย 2 ชั้น',
    checkMfaChecking: 'กำลังตรวจสอบสถานะความปลอดภัย…',
    checkMfaVerified: 'ยืนยันตัวตนในเซสชันนี้แล้ว พร้อมสร้างร้าน',
    checkMfaNeedVerify:
      'เปิดใช้งานความปลอดภัย 2 ชั้นแล้ว กรุณายืนยันรหัสในเซสชันนี้ก่อนสร้างร้าน',
    checkMfaNeedSetup:
      'ยังไม่ได้เปิดใช้งานความปลอดภัย 2 ชั้น ระบบบังคับตั้งค่าก่อนสร้างร้าน',
    checkMfaError:
      'ตรวจสอบสถานะความปลอดภัยไม่สำเร็จ ลองใหม่หรือไปที่หน้าตั้งค่าร้าน',
    checkSetupLabel: 'ตั้งค่าร้านและเปิดใช้งาน (3 ขั้นตอน)',
    checkSetupPending:
      'กรอกข้อมูลร้าน รูปแบบบริการ โต๊ะ และช่องทางรับเงินให้ครบ 3 ขั้นตอน',
    actionSetupMfa: 'ตั้งค่าความปลอดภัย 2 ชั้น',
    actionVerifyMfa: 'ยืนยันตัวตน 2 ชั้นเพื่อไปต่อ',
    actionStartSetup: 'เริ่มตั้งค่าร้านค้า',
    actionContinueSetup: 'ไปหน้าตั้งค่าร้านต่อ',
    prepTitle: 'สิ่งที่ควรเตรียมก่อนเริ่มสมัครร้านค้า',
    prepDescription:
      'เตรียมข้อมูลเหล่านี้ให้พร้อม เพื่อให้การตั้งค่าร้านเสร็จภายในไม่กี่นาที',
    prepAccountTitle: 'บัญชีอีเมลและแอปยืนยันตัวตน',
    prepAccountBody:
      'ใช้อีเมลที่รับรหัสยืนยันได้จริง พร้อมแอปยืนยันตัวตนสำหรับปกป้องสิทธิ์เจ้าของร้าน',
    prepStoreTitle: 'ข้อมูลร้านและรูปแบบบริการ',
    prepStoreBody:
      'ชื่อร้านอาหาร เบอร์โทรติดต่อ ที่อยู่ร้าน และเลือกว่าเปิดรับทานที่ร้าน ซื้อกลับ หรือเดลิเวอรี',
    prepTableTitle: 'โซนและชื่อโต๊ะ (กรณีทานที่ร้าน)',
    prepTableBody:
      'เตรียมจำนวนและชื่อโต๊ะเพื่อสร้าง QR ประจำโต๊ะสำหรับให้ลูกค้าสแกนสั่งอาหารได้ทันที',
    prepPaymentTitle: 'ช่องทางรับเงินวันเปิดร้าน',
    prepPaymentBody:
      'รองรับเงินสดและโอนเงินทันทีตั้งแต่วันแรก (PromptPay และบัตรต้องรอเชื่อมต่อผู้ให้บริการ)',
    guideTitle: 'วิธีใช้งานและขั้นตอนเปิดร้านค้า',
    guideDescription:
      'ขั้นตอนตั้งแต่สร้างบัญชีจนถึงเปิดหน้าร้านออนไลน์และเริ่มรับออเดอร์จริง',
    guideStepLabel: 'ขั้นตอนที่ {step}',
    guideStep1Title: 'สมัครบัญชีและยืนยันอีเมล',
    guideStep1Body:
      'ลงทะเบียนด้วยอีเมลหรือบัญชี Google จากนั้นกดยืนยันอีเมลเพื่อปลดล็อกสิทธิ์การสร้างร้าน',
    guideStep2Title: 'เปิดใช้งานความปลอดภัย 2 ชั้น',
    guideStep2Body:
      'ตั้งค่ายืนยันตัวตน 2 ชั้นและบันทึกรหัสกู้คืนไว้ในที่ปลอดภัย',
    guideStep3Title: 'ตั้งค่าร้าน 3 ขั้นตอน',
    guideStep3Body:
      'กรอกข้อมูลร้านอาหาร รูปแบบบริการ โต๊ะทานอาหาร ช่องทางรับเงิน และกดเปิดใช้งานร้าน',
    guideStep4Title: 'เพิ่มเมนูและเปิดหน้าร้านออนไลน์',
    guideStep4Body:
      'เพิ่มรายการเมนู ตั้งค่าเวลาเปิด-ปิดและเผยแพร่หน้าร้านออนไลน์ พร้อมเปิดกะเมื่อเริ่มขาย',
    guideFullManual: 'อ่านคู่มือการใช้งานร้านค้าฉบับเต็ม',
    pricingTitle: 'แพ็กเกจและค่าบริการ',
    pricingDescription:
      'รายละเอียดการใช้งานจริงในระบบ VELOPOS เวอร์ชันปัจจุบัน',
    pricingBadge: 'ช่วงเปิดให้บริการ · Pilot Program',
    pricingPlanName: 'แพ็กเกจร้านอาหารครบชุด',
    pricingPrice: 'ไม่มีค่าบริการรายเดือนในระบบปัจจุบัน',
    pricingPriceNote:
      'เวอร์ชันปัจจุบันเปิดให้เจ้าของร้านสร้างร้านและใช้งานฟีเจอร์หลักได้ครบชุดโดยไม่มีการเรียกเก็บค่าสมาชิกผ่านระบบอัตโนมัติ',
    pricingIncludesTitle: 'ความสามารถที่รวมอยู่ในระบบปัจจุบัน',
    pricingFeature1: 'ระบบ POS หน้าร้าน เปิด-ปิดกะขาย และออกใบเสร็จ',
    pricingFeature2: 'จัดการออเดอร์ออนไลน์และคิวครัวเฉพาะรายการที่ชำระเงินแล้ว',
    pricingFeature3: 'สร้างและจัดการ QR Code ประจำโต๊ะสำหรับสั่งอาหารที่ร้าน',
    pricingFeature4:
      'หน้าร้านออนไลน์สำหรับลูกค้า พร้อมตัวเลือกทานที่ร้าน ซื้อกลับ และเดลิเวอรี',
    pricingFeature5:
      'รายงานยอดขาย การคืนเงิน และบันทึกตรวจสอบการเปลี่ยนแปลงสำคัญ',
    pricingPaymentNoteTitle: 'หมายเหตุด้านช่องทางรับชำระเงิน',
    pricingPaymentNoteBody:
      'ระบบพร้อมใช้งานเงินสดและโอนเงินตั้งแต่วันแรก ส่วน PromptPay อัตโนมัติและการรับบัตรเครดิต/เดบิตอยู่ในสถานะรอตั้งค่า Merchant ID และเชื่อมต่อผู้ให้บริการชำระเงิน',
    faqTitle: 'คำถามที่พบบ่อยก่อนสมัครร้านค้า',
    faq1Q: 'สมัครร้านค้าแล้วเปิดใช้งานได้ทันทีเลยหรือไม่?',
    faq1A:
      'ได้ทันทีครับ เมื่อยืนยันอีเมล ตั้งค่าความปลอดภัย 2 ชั้น และกรอกข้อมูลตั้งค่าร้านครบ 3 ขั้นตอนแล้ว ระบบจะสร้างพื้นที่จัดการร้านให้ทันที จากนั้นคุณสามารถเพิ่มเมนูและกดเผยแพร่หน้าร้านได้เลย',
    faq2Q: 'ทำไมต้องตั้งค่าความปลอดภัย 2 ชั้นก่อนสร้างร้าน?',
    faq2A:
      'เพื่อป้องกันบัญชีเจ้าของร้านจากการเข้าถึงโดยไม่ได้รับอนุญาต เนื่องจากการสร้างร้าน การตั้งค่าการรับเงิน และข้อมูลยอดขายเป็นสิทธิ์ระดับเจ้าของร้าน',
    faq3Q: 'หนึ่งบัญชีสามารถสร้างได้กี่ร้านค้า?',
    faq3A:
      'ตามนโยบายปัจจุบันในโหมดหลายร้านค้า หนึ่งบัญชีเจ้าของร้านสามารถสร้างร้านอาหารที่ใช้งานอยู่ได้ 1 ร้าน และหากระบบตั้งค่าเป็นโหมดร้านเดียวจะจำกัดเฉพาะร้านที่กำหนดไว้',
    faq4Q:
      'หลังเปิดร้านแล้ว ต้องทำอะไรต่อเพื่อให้ลูกค้าเห็นร้านบนหน้าร้านออนไลน์?',
    faq4A:
      'เข้าไปเพิ่มหมวดหมู่และเมนูอาหารในหน้าจัดการเมนู แล้วเปิดเผยแพร่หน้าร้านออนไลน์พร้อมตั้งเวลาเปิด-ปิดร้านในหน้าตั้งค่าหน้าร้าน',
    faqViewAll: 'ดูคำถามที่พบบ่อยทั้งหมด',
    faqSupport: 'ติดต่อทีมช่วยเหลือ',
  },
  en: {
    backToHome: 'Back to home',
    heroBadge: 'For restaurants · VELOPOS',
    heroTitle: 'Open your restaurant on VELOPOS',
    heroDescription:
      'Unify counter POS, real-time kitchen queue, table QR ordering, and your online storefront in one platform.',
    heroHighlightsAria: 'Core capabilities for restaurants',
    highlightPos: 'Counter POS & shift register',
    highlightKitchen: 'Kitchen queue for paid orders only',
    highlightQr: 'Table QR ordering',
    highlightShop: 'Online storefront ordering',
    gatewayRegionLabel: 'Store registration status',
    gatewayChecking: 'Checking account status…',
    gatewayCheckFailed: 'Could not verify store status right now.',
    gatewayReadyTitle: 'Start setting up your store',
    gatewayReadyLead:
      'Set up your restaurant at your own pace and access your store workspace as soon as verification is complete.',
    gatewaySignUp: 'Create account to open a store',
    gatewaySignIn: 'Sign in with an existing account to open a store',
    gatewayAnonymousNote:
      'Email verification and two-factor security are required before creating a store.',
    gatewayVerifyTag: 'Email verification required',
    gatewayVerifyTitle: 'Verify your email before creating a store',
    gatewayVerifyBody:
      'You are signed in, but your email address must be verified before you can open a restaurant.',
    gatewayVerifyAction: 'Verify email to continue',
    gatewayHasStoreTag: 'Store already active',
    gatewayHasStoreTitle: 'This account already owns a store',
    gatewayHasStoreBody:
      'Open your management workspace to update menus, process orders, monitor the kitchen queue, and publish your storefront.',
    gatewayManageStore: 'Manage store',
    gatewayExploreShops: 'View online storefront',
    gatewayDisabledTag: 'Store creation disabled',
    gatewayDisabledTitle: 'Additional store creation is disabled',
    gatewayDisabledBody:
      'This deployment runs in single-store mode, so new merchant stores cannot be created from standard accounts.',
    gatewayHelpLink: 'Open help guide',
    gatewayChecklistTitle: 'Pre-setup readiness',
    checkAccountLabel: 'Account & email verification',
    checkAccountDone: 'Email verified',
    checkMfaLabel: 'Two-factor security',
    checkMfaChecking: 'Checking two-factor status…',
    checkMfaVerified: 'Verified for this session — ready to create a store',
    checkMfaNeedVerify:
      'Two-factor security is enabled. Verify your code for this session before creating a store.',
    checkMfaNeedSetup:
      'Two-factor security is not enabled yet. Set it up first to unlock store creation.',
    checkMfaError:
      'Could not confirm two-factor status. Retry or continue to store setup.',
    checkSetupLabel: 'Store setup wizard (3 steps)',
    checkSetupPending:
      'Complete your store profile, service modes, tables, and payment methods in 3 steps',
    actionSetupMfa: 'Set up two-factor security',
    actionVerifyMfa: 'Verify two-factor security to continue',
    actionStartSetup: 'Start store setup',
    actionContinueSetup: 'Continue to store setup',
    prepTitle: 'What to prepare before you start',
    prepDescription:
      'Have these essentials ready so you can finish store onboarding in just a few minutes.',
    prepAccountTitle: 'Email & Authenticator app',
    prepAccountBody:
      'Use an accessible email address and an authenticator app for owner protection.',
    prepStoreTitle: 'Restaurant profile & service modes',
    prepStoreBody:
      'Store name, contact phone, address, and whether you support dine-in, takeaway, or delivery.',
    prepTableTitle: 'Dining zones & table names',
    prepTableBody:
      'Prepare your dining tables if you offer dine-in service so table QR codes can be generated.',
    prepPaymentTitle: 'Day-one payment methods',
    prepPaymentBody:
      'Cash and bank transfer are ready immediately; PromptPay and card gateways require provider setup.',
    guideTitle: 'How store onboarding works',
    guideDescription:
      'The complete journey from creating your account to taking live orders on your storefront.',
    guideStepLabel: 'Step {step}',
    guideStep1Title: 'Create account & verify email',
    guideStep1Body:
      'Register with email or Google sign-in, then confirm your email address to unlock store onboarding.',
    guideStep2Title: 'Enable two-factor security',
    guideStep2Body:
      'Configure two-factor authentication and store your one-time recovery codes safely.',
    guideStep3Title: 'Complete 3-step store setup',
    guideStep3Body:
      'Enter restaurant info, service modes, dining tables, payment channels, and activate your store.',
    guideStep4Title: 'Add menu items & publish storefront',
    guideStep4Body:
      'Add dishes in Menu management, publish your storefront hours, and open a POS shift to sell.',
    guideFullManual: 'Read the full merchant manual',
    pricingTitle: 'Plans and pricing',
    pricingDescription:
      'Transparent capabilities included in the current VELOPOS release.',
    pricingBadge: 'Current release · Pilot Program',
    pricingPlanName: 'Complete Restaurant Suite',
    pricingPrice: 'No monthly subscription fee in the current release',
    pricingPriceNote:
      'In the current version, restaurant owners can create a store and use the core tools without automated subscription billing.',
    pricingIncludesTitle: 'Included capabilities',
    pricingFeature1:
      'Counter POS terminal, register shift open/close, and receipts',
    pricingFeature2:
      'Online order handling and paid-only kitchen queue admission',
    pricingFeature3: 'Table QR generation and dine-in table ordering support',
    pricingFeature4:
      'Customer online storefront with dine-in, takeaway, and delivery options',
    pricingFeature5:
      'Sales summaries, refund tracking, and immutable audit logs',
    pricingPaymentNoteTitle: 'Payment gateway availability',
    pricingPaymentNoteBody:
      'Cash and bank transfer work from day one. Automated PromptPay and card payments require merchant ID and payment provider configuration.',
    faqTitle: 'Frequently asked questions for merchants',
    faq1Q: 'Can I start using the store immediately after setup?',
    faq1A:
      'Yes. Once email verification, two-factor security, and the 3-step store setup are completed, your management workspace opens immediately. Then add menu items and publish your storefront.',
    faq2Q: 'Why is two-factor security required before creating a store?',
    faq2A:
      'Owner accounts control store settings, payment configuration, and sales records, so two-factor verification protects store ownership from unauthorized access.',
    faq3Q: 'How many stores can one account create?',
    faq3A:
      'Under the current multi-store policy, one owner account can create one active restaurant. In single-store deployments, new store creation is disabled.',
    faq4Q: 'How does my store appear to customers on the storefront?',
    faq4A:
      'Add categories and dishes in Menu management, then publish your storefront and opening hours under Storefront Settings.',
    faqViewAll: 'View all FAQs',
    faqSupport: 'Contact support',
  },
});
