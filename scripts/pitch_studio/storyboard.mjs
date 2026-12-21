/**
 * SabiEdu Master Pitch Storyboard
 * Scope: 8 Executive Pillars covering all 53 ERP modules + Public Website + Student/Parent Portal
 * Target Audience: Kenyan School Directors, Principals & Boards of Management
 * Voice: Microsoft Kenyan English Female (en-KE-AsiliaNeural)
 */

export const PILLARS = [
  {
    id: 'p01',
    num: 1,
    filename: '01_Multi_Campus_Admissions_SIS.mp4',
    title: 'Multi-Campus Command, Admissions & SIS',
    shortTitle: 'Multi-Campus & SIS',
    subtitle: 'Govern every Nairobi & Mombasa campus from one real-time academic command centre.',
    modules: ['Multi Campus', 'Admissions', 'Students', 'SIS', 'OnBoarding'],
    scenes: [
      {
        id: 'p01_title',
        type: 'title_card',
        tts: 'Pillar one: Multi-Campus Command, Digital Admissions, and Student Information Systems.',
      },
      {
        id: 'p01_s1_apps',
        type: 'browser',
        userId: 1,
        url: '/openeducat/apps_menu',
        banner: {
          kicker: 'PILLAR 01 · MULTI-CAMPUS ARCHITECTURE',
          headline: '53 Unified Modules. One Group Command Centre.',
          summary: 'Manage Nursery, Primary, Junior High, Senior High and regional campuses from a single login.',
          tags: ['Multi Campus', '53 Enterprise Apps', 'Instant Switcher'],
        },
        actions: [
          { atSec: 2.2, fn: 'spotlight', text: 'OERB-HQ' },
          { atSec: 5.5, fn: 'scroll', y: 260, smooth: true },
          { atSec: 9.5, fn: 'scroll', y: 0, smooth: true },
        ],
        tts: 'Welcome to Sabi Edu. Every campus in your school group—from Nursery and Primary in Nairobi to Senior High and Mombasa—runs inside fifty-three connected modules with instant campus switching at the top.',
      },
      {
        id: 'p01_s2_admissions',
        type: 'browser',
        userId: 1,
        url: '/openeducat/admissions/op.admission?view=kanban',
        banner: {
          kicker: 'DIGITAL ADMISSIONS PIPELINE',
          headline: 'Zero Paper Files from Inquiry to Enrollment',
          summary: 'Track every prospective family across Draft, Verified, Admitted and Enrolled stages automatically.',
          tags: ['Admissions', 'Stage Kanban', 'Audit Trail'],
        },
        actions: [
          { atSec: 3.0, fn: 'scroll', y: 220, smooth: true },
          { atSec: 6.5, fn: 'scroll', y: 0, smooth: true },
        ],
        tts: 'In Admissions, directors see every family inquiry move seamlessly from application and document verification through interview to final enrollment—zero lost forms and instant seat forecasting.',
      },
      {
        id: 'p01_s3_student_360',
        type: 'browser',
        userId: 1,
        url: '/openeducat/students/op.student/1',
        banner: {
          kicker: '360° STUDENT INFORMATION SYSTEM',
          headline: 'Every Learner’s Complete Academic & Welfare Dossier',
          summary: 'Subjects, attendance, medical clinic logs, discipline, library loans and fees linked in one profile.',
          tags: ['Students', 'SIS', 'Health & Discipline'],
        },
        actions: [
          { atSec: 3.5, fn: 'scroll', y: 320, smooth: true },
          { atSec: 7.5, fn: 'scroll', y: 0, smooth: true },
        ],
        tts: 'Open any learner profile and principals immediately access grades, attendance history, fees status, infirmary notes, and parent contacts without hunting across spreadsheets.',
      },
      {
        id: 'p01_s4_multicampus_onboarding',
        type: 'browser',
        userId: 1,
        url: '/openeducat/multi_campus/res.company',
        banner: {
          kicker: 'CAMPUS GOVERNANCE & ONBOARDING',
          headline: 'Branded Campuses, Shared Standards, Guided Rollout',
          summary: 'Isolate campus finances and timetables while giving board directors a consolidated group view.',
          tags: ['Multi Campus', 'OnBoarding', 'OERB Governance'],
        },
        actions: [
          { atSec: 3.0, fn: 'scroll', y: 180, smooth: true },
        ],
        tts: 'Each campus keeps its own academic branding, fee prefix, and onboarding checklist, while directors oversee the entire group from one unified command centre.',
      },
    ],
  },

  {
    id: 'p02',
    num: 2,
    filename: '02_LMS_Timetable_Attendance_Classroom.mp4',
    title: 'Modern LMS, Timetable, Attendance & Classroom Delivery',
    shortTitle: 'LMS & Classroom',
    subtitle: 'Structured chapters with video lessons, PDFs, notes, timetables and digital roll call.',
    modules: ['LMS', 'Time Table', 'Class Attendances', 'Assignments', 'Calendar'],
    scenes: [
      {
        id: 'p02_title',
        type: 'title_card',
        tts: 'Pillar two: Modern e-Learning, Smart Timetables, Class Attendance, and Assignments.',
      },
      {
        id: 'p02_s1_lms_chapters',
        type: 'browser',
        userId: 1,
        url: '/openeducat/lms/op.course/6',
        banner: {
          kicker: 'CHAPTER-BASED COURSE BUILDER',
          headline: 'Organize Every Term by Chapter, Video, PDF & Quiz',
          summary: 'Teachers combine YouTube lessons, revision PDFs, articles and quizzes in clean drag-order chapters.',
          tags: ['LMS Builder', 'Chapters', 'IGCSE & CBC Ready'],
        },
        actions: [
          { atSec: 1.5, fn: 'clickText', selector: 'button', text: 'Content' },
          { atSec: 4.0, fn: 'scroll', y: 380, smooth: true },
          { atSec: 8.5, fn: 'scroll', y: 180, smooth: true },
        ],
        tts: 'Inside the Learning Management System, teachers organize courses into clean chapters combining embedded videos, revision P D F booklets, rich reading notes, and unit quizzes in exact sequence.',
      },
      {
        id: 'p02_s2_lms_player',
        type: 'browser',
        userId: 6,
        url: '/courses',
        banner: {
          kicker: 'INTERACTIVE STUDENT LMS PLAYER',
          headline: 'Distraction-Free Lessons, Embedded PDFs & Live Progress',
          summary: 'Learners watch embedded YouTube lessons, read notes in-browser, and track chapter completion.',
          tags: ['Student Player', 'Embedded PDF & Video', 'Chapter Progress'],
        },
        preActions: [
          { fn: 'openCourseCard', title: 'Mombasa Year 10' },
          { fn: 'clickText', selector: 'div', text: 'Refraction of Light — Video Explainer' },
        ],
        actions: [
          { atSec: 6.5, fn: 'clickText', selector: 'div', text: 'Unit Quiz — Refraction of Light' },
          { atSec: 9.0, fn: 'scroll', y: 180, smooth: true },
        ],
        tts: 'Learners open a distraction-free course player showing chapter progress counters, ad-free embedded video lessons, revision P D F booklets, and interactive unit quizzes right inside their browser.',
      },
      {
        id: 'p02_s3_timetable',
        type: 'browser',
        userId: 1,
        url: '/openeducat/timetable/op.session',
        banner: {
          kicker: 'CLASH-FREE TIMETABLE & CALENDAR',
          headline: 'Automated Teacher, Classroom & Subject Scheduling',
          summary: 'Coordinate IGCSE, Edexcel and CBC class periods synced straight to faculty and school calendars.',
          tags: ['Time Table', 'Calendar', 'Zero Clashes'],
        },
        actions: [
          { atSec: 3.5, fn: 'scroll', y: 200, smooth: true },
        ],
        tts: 'Smart timetables keep every teacher, stream, and science lab free of double-bookings, syncing automatically with the school calendar and teacher portals.',
      },
      {
        id: 'p02_s4_attendance_assignments',
        type: 'browser',
        userId: 1,
        url: '/openeducat/attendance/op.attendance.sheet/1',
        banner: {
          kicker: 'DIGITAL ROLL CALL & ASSIGNMENTS',
          headline: 'Real-Time Classroom Attendance & Coursework Tracking',
          summary: 'One-click attendance registers alert parents promptly while homework flows online.',
          tags: ['Class Attendances', 'Assignments', 'Parent Alerts'],
        },
        actions: [
          { atSec: 3.0, fn: 'scroll', y: 300, smooth: true },
          { atSec: 7.0, fn: 'scroll', y: 0, smooth: true },
        ],
        tts: 'Teachers mark daily class attendance in seconds and issue graded assignments with live submission deadlines—giving principals immediate visibility into learner engagement.',
      },
    ],
  },

  {
    id: 'p03',
    num: 3,
    filename: '03_Exams_OMR_Quizzes_Gradebook.mp4',
    title: 'Examinations, OMR, Auto-Graded Quizzes & Gradebook',
    shortTitle: 'Exams & Gradebook',
    subtitle: 'Rigorous assessments from IGCSE & CBC continuous grading to secure server-marked quizzes.',
    modules: ['Exams', 'Grade Book', 'Quiz', 'Thesis', 'OMR'],
    scenes: [
      {
        id: 'p03_title',
        type: 'title_card',
        tts: 'Pillar three: Examinations, Automated Gradebooks, Online Quizzes, O M R, and Research Theses.',
      },
      {
        id: 'p03_s1_exams',
        type: 'browser',
        userId: 1,
        url: '/openeducat/exams/op.exam/1',
        banner: {
          kicker: 'EXAMINATION OPERATIONS',
          headline: 'End-to-End Exam Sessions, Venues & Mark Sheets',
          summary: 'Schedule CAIE, Pearson Edexcel, or CBC assessments across rooms and invigilators cleanly.',
          tags: ['Exams', 'Mark Sheets', 'Exam Boards'],
        },
        actions: [
          { atSec: 3.2, fn: 'scroll', y: 260, smooth: true },
        ],
        tts: 'Managing term examinations becomes effortless—coordinate exam sessions, examination rooms, candidate roll numbers, and subject mark sheets with full audit accuracy.',
      },
      {
        id: 'p03_s2_gradebook',
        type: 'browser',
        userId: 1,
        url: '/openeducat/gradebook/gradebook.gradebook/1',
        banner: {
          kicker: 'AUTOMATED GRADE BOOK',
          headline: 'Weighted Coursework, Mock Exams & Report Cards',
          summary: 'Compute student averages, grades and transcripts instantly across multiple grading scales.',
          tags: ['Grade Book', 'Transcripts', 'Zero Manual Errors'],
        },
        actions: [
          { atSec: 3.2, fn: 'scroll', y: 280, smooth: true },
        ],
        tts: 'Our Grade Book combines coursework, practicals, and final exams automatically using your chosen grading scale—eliminating end-of-term spreadsheet headaches.',
      },
      {
        id: 'p03_s3_quiz',
        type: 'browser',
        userId: 1,
        url: '/openeducat/quiz/op.quiz/2',
        banner: {
          kicker: 'ANTI-CHEAT SERVER-MARKED QUIZZES',
          headline: 'Multiple Choice, Numeric & Teacher-Marked Essays',
          summary: 'Answer keys never reach student browsers; passing unlocks LMS completion automatically.',
          tags: ['Quiz Engine', 'Server Marked', 'Pass Gates'],
        },
        actions: [
          { atSec: 2.5, fn: 'scroll', y: 320, smooth: true },
        ],
        tts: 'Online quizzes grade multiple-choice and numeric answers securely on the server—never exposing answer keys to learners—while routing written essays directly to the teacher.',
      },
      {
        id: 'p03_s4_omr_thesis',
        type: 'browser',
        userId: 1,
        url: '/openeducat/omr/op.omr.exam/1',
        banner: {
          kicker: 'OMR SCANNING & EXTENDED RESEARCH',
          headline: 'High-Speed Mock OMR Papers & Senior Thesis Tracking',
          summary: 'Generate and score multiple-choice answer sheets plus supervise Sixth Form extended essays.',
          tags: ['OMR Exams', 'Thesis Supervision', 'Senior School'],
        },
        actions: [
          { atSec: 3.0, fn: 'scroll', y: 240, smooth: true },
        ],
        tts: 'Rounding out assessments, Sabi Edu supports rapid O M R answer-sheet evaluation alongside structured supervisor milestones for senior research projects and extended essays.',
      },
    ],
  },

  {
    id: 'p04',
    num: 4,
    filename: '04_Fees_MPesa_Accounting_Procurement.mp4',
    title: 'Fees Collection, M-Pesa, Accounting & Procurement',
    shortTitle: 'Fees & Finance',
    subtitle: 'Kenyan Shilling fee plans, instant M-Pesa STK Push settlement, stores and director approvals.',
    modules: ['Accounting', 'Sales', 'Purchase', 'Inventory', 'CRM', 'Approvals'],
    scenes: [
      {
        id: 'p04_title',
        type: 'title_card',
        tts: 'Pillar four: School Fees in Kenyan Shillings, M-Pesa Collections, Accounting, and Procurement Controls.',
      },
      {
        id: 'p04_s1_fees_plan',
        type: 'browser',
        userId: 1,
        url: '/openeducat/sis/op.fees.plan/1',
        banner: {
          kicker: 'TERMLY FEE STRUCTURES',
          headline: 'Automated KES Fee Plans for Tuition, Transport & Meals',
          summary: 'Assign standardized fee structures per year group and campus with zero manual billing.',
          tags: ['Fees Plans', 'KES Multi-Term', 'Zero Leakage'],
        },
        actions: [
          { atSec: 3.0, fn: 'scroll', y: 280, smooth: true },
        ],
        tts: 'Financial integrity starts with structured termly fee plans in Kenyan Shillings—combining tuition, transport, and co-curricular charges automatically per year group.',
      },
      {
        id: 'p04_s2_invoices_mpesa',
        type: 'browser',
        userId: 1,
        url: '/openeducat/accounting/account.move/1',
        banner: {
          kicker: 'M-PESA & LEDGER ACCOUNTING',
          headline: 'Instant Parent Invoices with Direct M-Pesa STK Push',
          summary: 'Parents settle term fees right from their phone and receipts reconcile straight into your ledger.',
          tags: ['Accounting', 'M-Pesa Integration', 'Auto Reconciliation'],
        },
        actions: [
          { atSec: 3.2, fn: 'scroll', y: 260, smooth: true },
          { atSec: 7.0, fn: 'scroll', y: 0, smooth: true },
        ],
        tts: 'Every invoice links straight to M-Pesa S T K Push and bank journals. When a parent pays from their phone, the receipt, student balance, and general ledger update immediately.',
      },
      {
        id: 'p04_s3_crm_sales',
        type: 'browser',
        userId: 1,
        url: '/openeducat/crm/crm.lead?view=kanban',
        banner: {
          kicker: 'ADMISSIONS CRM & UNIFORM SALES',
          headline: 'Convert Parent Inquiries & Manage School Shop Orders',
          summary: 'Capture website tour bookings in CRM while tracking uniform, bookshop and exam fee orders.',
          tags: ['CRM Pipeline', 'Sales Orders', 'Fee Inquiries'],
        },
        actions: [
          { atSec: 3.0, fn: 'scroll', y: 220, smooth: true },
        ],
        tts: 'Meanwhile, Admissions C R M ensures every parent tour and sibling inquiry receives timely follow-up, alongside full bookshop and school uniform sales invoicing.',
      },
      {
        id: 'p04_s4_stores_approvals',
        type: 'browser',
        userId: 1,
        url: '/openeducat/approvals/multi.approval.type',
        banner: {
          kicker: 'PURCHASE, STORES & DIRECTOR APPROVALS',
          headline: 'Full Control Over Campus Requisitions & Supplier Spend',
          summary: 'Route department purchases, kitchen stock and capital spend through audited director sign-off.',
          tags: ['Approvals', 'Purchase', 'Inventory'],
        },
        actions: [
          { atSec: 3.0, fn: 'scroll', y: 180, smooth: true },
        ],
        tts: 'Campus stores, vendor purchase orders, and multi-tier management approvals guarantee complete financial oversight before a single shilling leaves the school.',
      },
    ],
  },

  {
    id: 'p05',
    num: 5,
    filename: '05_HR_Payroll_Teacher_Self_Service.mp4',
    title: 'HR, Kenyan Payroll & Teacher Self-Service Privacy',
    shortTitle: 'HR & Staff Privacy',
    subtitle: 'Manage staff across campuses while isolating payslips, leave and tickets per employee.',
    modules: ['Human Resources', 'Time Off', 'Expenses', 'Recruitment', 'Job', 'Helpdesk'],
    scenes: [
      {
        id: 'p05_title',
        type: 'title_card',
        tts: 'Pillar five: Human Resources, Payroll, Recruitment, and Confidential Staff Self-Service.',
      },
      {
        id: 'p05_s1_hr_directory',
        type: 'browser',
        userId: 1,
        url: '/openeducat/hr/hr.employee?view=kanban',
        banner: {
          kicker: 'CENTRAL HR & RECRUITMENT',
          headline: 'Faculty, Support Staff & Open Vacancies Across Campuses',
          summary: 'Track contracts, job postings, recruitment pipelines and staff expenses in one HR suite.',
          tags: ['Human Resources', 'Recruitment', 'Job Board', 'Expenses'],
        },
        actions: [
          { atSec: 3.0, fn: 'scroll', y: 200, smooth: true },
        ],
        tts: 'Your H R office manages every teacher and staff contract, public vacancy board, recruitment pipeline, and reimbursable expense claim across all campuses from one place.',
      },
      {
        id: 'p05_s2_simon_payslip',
        type: 'browser',
        userId: 6,
        url: '/openeducat/hr/hr.payslip',
        banner: {
          kicker: 'STRICT RECORD-LEVEL PRIVACY · TEACHER VIEW',
          headline: 'Teachers View Only Their Own Monthly Payslip',
          summary: 'Logged in as Simon Njoroge: other employees’ salaries are completely hidden by system rules.',
          tags: ['Private Payslips', 'Simon Njoroge', 'Zero Cross-Access'],
        },
        actions: [
          { atSec: 2.5, fn: 'clickText', selector: 'tr', text: 'Simon Njoroge' },
          { atSec: 6.5, fn: 'scroll', y: 240, smooth: true },
        ],
        tts: 'Watch what happens when teacher Simon Njoroge signs in. Strict record-level security ensures Simon can open his own monthly payslip, without ever seeing another colleague’s salary.',
      },
      {
        id: 'p05_s3_simon_leave',
        type: 'browser',
        userId: 6,
        url: '/openeducat/time_off/hr.leave',
        banner: {
          kicker: 'STAFF SELF-SERVICE · TIME OFF',
          headline: 'Paperless Leave Requests with Principal Approval Workflow',
          summary: 'Teachers submit medical or academic leave in seconds and track approval status privately.',
          tags: ['Time Off', 'Private Requests', 'Leave Balances'],
        },
        actions: [
          { atSec: 2.5, fn: 'clickText', selector: 'tr', text: 'Academic Research' },
        ],
        tts: 'From his own portal, any teacher requests medical or personal time off in seconds—routing straight to the principal for one-click approval.',
      },
      {
        id: 'p05_s4_simon_helpdesk',
        type: 'browser',
        userId: 6,
        url: '/openeducat/helpdesk/helpdesk.ticket',
        banner: {
          kicker: 'CONFIDENTIAL STAFF HELPDESK',
          headline: 'Raise IT, Facilities or HR Tickets in Complete Privacy',
          summary: 'Staff log maintenance or payroll support tickets that remain confidential to them and support teams.',
          tags: ['Helpdesk', 'SLA Tracking', 'Confidential'],
        },
        actions: [
          { atSec: 3.0, fn: 'scroll', y: 180, smooth: true },
        ],
        tts: 'Even internal I T, facilities, and payroll support tickets remain strictly private to the staff member who raised them—protecting staff trust across your institution.',
      },
    ],
  },

  {
    id: 'p06',
    num: 6,
    filename: '06_Campus_Transport_Fleet_Library_Alumni.mp4',
    title: 'Campus Life: Transport, Fleet, Library, Events & Alumni',
    shortTitle: 'Campus & Library',
    subtitle: 'School bus routes, vehicle compliance, print & digital libraries, events and alumni.',
    modules: ['Campus', 'Transportation', 'Fleet', 'Library', 'Digital Library', 'Events', 'Placements', 'Alumni'],
    scenes: [
      {
        id: 'p06_title',
        type: 'title_card',
        tts: 'Pillar six: Campus Operations, School Transport, Fleet Compliance, Libraries, Events, and Alumni.',
      },
      {
        id: 'p06_s1_fleet_transport',
        type: 'browser',
        userId: 1,
        url: '/openeducat/fleet/fleet.vehicle/1',
        banner: {
          kicker: 'FLEET & STUDENT TRANSPORT',
          headline: 'Track Every School Bus, Route Pass & Service Log',
          summary: 'Monitor bus registration, insurance renewals, odometer logs and student transport stops.',
          tags: ['Fleet Management', 'Transportation', 'Route Safety'],
        },
        actions: [
          { atSec: 3.0, fn: 'scroll', y: 260, smooth: true },
        ],
        tts: 'For busy Kenyan school mornings, Sabi Edu tracks every bus—like Parklands Bus K D N four-zero-two-A—alongside route passes, service reminders, and vehicle compliance.',
      },
      {
        id: 'p06_s2_library',
        type: 'browser',
        userId: 1,
        url: '/openeducat/library/op.media',
        banner: {
          kicker: 'PHYSICAL LIBRARY & BARCODE LENDING',
          headline: 'Catalogue Textbooks, Issue Library Cards & Manage Returns',
          summary: 'Full ISBN book catalogue with student borrowing history, reservations and overdue tracking.',
          tags: ['Library', 'Barcode Issue', 'Media Queue'],
        },
        actions: [
          { atSec: 3.0, fn: 'scroll', y: 180, smooth: true },
        ],
        tts: 'Your school librarian gets full barcode issue-and-return workflows for every textbook and revision guide, complete with library cards and automatic overdue tracking.',
      },
      {
        id: 'p06_s3_digital_library',
        type: 'browser',
        userId: 1,
        url: '/digital-library',
        banner: {
          kicker: '24/7 DIGITAL LIBRARY PORTAL',
          headline: 'School-Wide Past Papers, eBooks & Video Revision Guides',
          summary: 'Learners access curated Edexcel, IGCSE and CBC revision materials anytime from home.',
          tags: ['Digital Library', 'eBooks & Video', '24/7 Access'],
        },
        actions: [
          { atSec: 3.0, fn: 'scroll', y: 240, smooth: true },
        ],
        tts: 'Extending beyond physical shelves, the Digital Library gives every student twenty-four-seven access to past papers, e-books, and revision videos from home.',
      },
      {
        id: 'p06_s4_campus_events_alumni',
        type: 'browser',
        userId: 1,
        url: '/openeducat/events/event.event',
        banner: {
          kicker: 'CAMPUS FACILITIES, EVENTS, PLACEMENTS & ALUMNI',
          headline: 'From Sports Days & Room Bookings to University Alumni',
          summary: 'Manage halls, Open Days, university career placements and lifelong alumni chapters.',
          tags: ['Campus Facilities', 'Events', 'Placements', 'Alumni'],
        },
        actions: [
          { atSec: 3.0, fn: 'scroll', y: 200, smooth: true },
        ],
        tts: 'From campus room bookings and parent open days to university career placements and thriving alumni chapters, every touchpoint of school life stays connected.',
      },
    ],
  },

  {
    id: 'p07',
    num: 7,
    filename: '07_Portals_Website_WhatsApp_Comms.mp4',
    title: 'Portals, Website, WhatsApp & Omnichannel Comms',
    shortTitle: 'Portals & WhatsApp',
    subtitle: 'Public admissions website, dedicated family portal, WhatsApp alerts and notice boards.',
    modules: ['Website', 'Whatsapp', 'Email Marketing', 'Live Chat', 'Surveys', 'Contacts', 'Discuss', 'Notice Board', 'Automated Marketing'],
    scenes: [
      {
        id: 'p07_title',
        type: 'title_card',
        tts: 'Pillar seven: Institutional Website, Parent and Student Portals, WhatsApp, and School Communications.',
      },
      {
        id: 'p07_s1_website',
        type: 'browser',
        userId: 1,
        url: '/',
        banner: {
          kicker: 'LIVE SCHOOL WEBSITE',
          headline: 'Admissions, Campus Tours, Job Board & Course Catalog Integrated',
          summary: 'Every inquiry, admission form and campus tour booking flows straight into SabiEdu.',
          tags: ['Website', 'Online Apply', 'Campus Tours'],
        },
        actions: [
          { atSec: 2.5, fn: 'scroll', y: 450, smooth: true },
          { atSec: 6.5, fn: 'scroll', y: 950, smooth: true },
        ],
        tts: 'Your public school website connects directly to the core E R P—prospective parents apply online, explore academic programmes, or book a campus tour without separate third-party forms.',
      },
      {
        id: 'p07_s2_student_portal',
        type: 'browser',
        userId: 4,
        url: '/my',
        banner: {
          kicker: 'DEDICATED PARENT & STUDENT PORTAL',
          headline: 'Grades, Timetables, Fee Invoices & M-Pesa in One Login',
          summary: 'Logged in as Student Aarav Shah: families check progress and clear fees anytime.',
          tags: ['Family Portal', 'Instant M-Pesa', 'Live Grades'],
        },
        actions: [
          { atSec: 3.0, fn: 'scroll', y: 360, smooth: true },
          { atSec: 7.5, fn: 'scroll', y: 0, smooth: true },
        ],
        tts: 'Inside the dedicated Student and Parent Portal, families view live attendance, exam results, e-learning progress, and pay school fee invoices directly via M-Pesa.',
      },
      {
        id: 'p07_s3_whatsapp',
        type: 'browser',
        userId: 1,
        url: '/openeducat/whatsapp',
        banner: {
          kicker: 'KENYA’S #1 PARENT CHANNEL · WHATSAPP',
          headline: 'Two-Way Parent WhatsApp Inbox & Automated Campaigns',
          summary: 'Send fee balance reminders, term dates and report alerts straight to parents on WhatsApp.',
          tags: ['WhatsApp Inbox', 'Broadcasts', 'Parent Engagement'],
        },
        actions: [
          { atSec: 3.0, fn: 'scroll', y: 240, smooth: true },
        ],
        tts: 'Because Kenyan parents live on WhatsApp, Sabi Edu builds in an official WhatsApp workspace for instant fee reminders, admissions follow-ups, and two-way parent support.',
      },
      {
        id: 'p07_s4_comms_outreach',
        type: 'browser',
        userId: 1,
        url: '/openeducat/notice_board/op.notice',
        banner: {
          kicker: 'OMNICHANNEL OUTREACH & GOVERNANCE',
          headline: 'Notice Board, Staff Discuss, Surveys, Email & Live Chat',
          summary: 'Unify parent newsletters, automated drips, satisfaction surveys, contacts and internal chat.',
          tags: ['Notice Board', 'Discuss', 'Surveys', 'Email & Live Chat', 'Automated Marketing'],
        },
        actions: [
          { atSec: 3.0, fn: 'scroll', y: 180, smooth: true },
        ],
        tts: 'Complete school communication adds digital Notice Boards, internal staff Discuss channels, central Contacts, Live Chat, parent Surveys, and automated email outreach.',
      },
    ],
  },

  {
    id: 'p08',
    num: 8,
    filename: '08_Executive_KPIs_AI_Documents_RBAC.mp4',
    title: 'Executive KPIs, AI Agents, Documents, E-Sign & RBAC',
    shortTitle: 'KPIs, AI & Security',
    subtitle: 'Boardroom KPI scorecards, BI dashboards, digital signatures, AI copilots and granular RBAC.',
    modules: ['Dashboards', 'KPI Dashboard', 'Spreadsheets', 'Documents', 'E-sign', 'AIO', 'Job Queue', 'Apps', 'Settings'],
    scenes: [
      {
        id: 'p08_title',
        type: 'title_card',
        tts: 'Pillar eight: Executive K P I Scorecards, Built-in A I, Digital Signatures, and Role-Based Security.',
      },
      {
        id: 'p08_s1_kpi_dashboard',
        type: 'browser',
        userId: 1,
        url: '/openeducat/kpi_dashboard',
        banner: {
          kicker: 'BOARDROOM KPI COMMAND CENTRE',
          headline: 'Live Fee Collection, Admissions & Attendance Scorecards',
          summary: 'Compare every campus in real time without waiting for monthly finance meetings.',
          tags: ['KPI Dashboard', 'BI Dashboards', 'Spreadsheets'],
        },
        actions: [
          { atSec: 3.0, fn: 'scroll', y: 260, smooth: true },
        ],
        tts: 'Directors never wait until end-of-term to know where the school stands. Our K P I Command Centre, B I Dashboards, and live Spreadsheets surface fee collection, admissions, and attendance instantly.',
      },
      {
        id: 'p08_s2_docs_esign',
        type: 'browser',
        userId: 1,
        url: '/openeducat/esign/e.sign.request',
        banner: {
          kicker: 'DOCUMENTS & LEGALLY AUDITABLE E-SIGN',
          headline: 'Paperless Parent Consent, Trip Forms & Staff Contracts',
          summary: 'Store institutional records in structured DMS folders and capture digital signatures in minutes.',
          tags: ['Documents DMS', 'Digital E-Sign', 'Zero Paper'],
        },
        actions: [
          { atSec: 3.0, fn: 'scroll', y: 180, smooth: true },
        ],
        tts: 'Replace stacks of paper consent slips and teacher contracts with centralized Document Management and one-click digital E-Signatures tracked right to parent emails.',
      },
      {
        id: 'p08_s3_ai_playground',
        type: 'browser',
        userId: 1,
        url: '/openeducat/aio',
        banner: {
          kicker: 'SABIEDU BUILT-IN AI STUDIO',
          headline: 'AI Assistants with Enterprise Guardrails for Leadership & Teachers',
          summary: 'Draft parent circulars, summarize trends and build lesson quizzes safely inside SabiEdu.',
          tags: ['AIO AI Agents', 'Guardrails', 'Smart Drafting'],
        },
        actions: [
          { atSec: 3.0, fn: 'scroll', y: 220, smooth: true },
        ],
        tts: 'Our built-in A I Studio helps administrators and teachers draft term circulars, generate assessment questions, and explore insights with institutional guardrails turned on.',
      },
      {
        id: 'p08_s4_rbac_settings',
        type: 'browser',
        userId: 1,
        url: '/openeducat/settings/res.users.role/2',
        banner: {
          kicker: 'ENTERPRISE ROLE SECURITY & SYSTEM CONTROLS',
          headline: 'Odoo-Grade Role Access Rights, Job Queues & Campus Settings',
          summary: 'Control exactly what Principals, Teachers, Accountants and Librarians see across all 412 models.',
          tags: ['RBAC Security', 'Settings', 'Apps', 'Job Queue'],
        },
        actions: [
          { atSec: 2.5, fn: 'scroll', y: 340, smooth: true },
          { atSec: 6.5, fn: 'scroll', y: 650, smooth: true },
        ],
        tts: 'And under Settings, Apps, and Background Job Queues, directors command fine-grained role-based access rights—guaranteeing every campus user sees only what their role permits.',
      },
    ],
  },
];

export const INTRO_CARD = {
  id: '00_intro',
  type: 'title_card',
  badge: 'EXECUTIVE PLATFORM WALKTHROUGH · KENYA',
  title: 'SabiEdu — Intelligent School & Campus ERP',
  subtitle: '53 Unified Modules Built for Kenyan Multi-Campus Schools, Cambridge IGCSE & CBC Excellence.',
  modules: ['Multi-Campus Kenya', 'M-Pesa & KES Finance', 'Modern LMS', 'WhatsApp & Portals', 'KPIs & Staff Privacy'],
  tts: 'Jambo, and welcome to Sabi Edu—the enterprise fifty-three-module school E R P engineered for ambitious Kenyan school directors, principals, and multi-campus institutions.',
};

export const OUTRO_CARD = {
  id: '99_outro',
  type: 'closing_card',
  badge: 'READY FOR YOUR CAMPUSES',
  title: 'One Platform. Every Campus. Zero Spreadsheets.',
  subtitle: 'Admissions · Modern LMS · Exams & Gradebook · M-Pesa Fees · HR Privacy · WhatsApp · Executive KPIs',
  modules: ['53 Integrated Modules', 'Nairobi & Mombasa Multi-Campus', 'M-Pesa & WhatsApp Native', 'Full Role-Based Privacy'],
  cta: 'Book a Live Campus Walkthrough · SabiEdu Institutional Deployment',
  tts: 'From admissions and interactive learning to M-Pesa fees, confidential staff self-service, and real-time boardroom dashboards—that is Sabi Edu. Let us partner to transform every campus in your school group.',
};
