/*
 * The ready-made Master Data lists (ADR 0128) every workspace starts with. They are ordinary rows once copied in:
 * administrators rename, deactivate or delete them like their own, and imported files add to them. Values are data,
 * shown as written (not translated), like the names of companies and people.
 */

/** Industries: Kunal's 40 first, then further ones also used by Company Discovery. Alphabetical on screen. */
export const SEED_INDUSTRIES: readonly string[] = [
  'Market Research', 'Marketing & Advertising', 'Information Technology', 'Software Development', 'Healthcare', 'Pharmaceuticals',
  'Biotechnology', 'Financial Services', 'Banking', 'Insurance', 'Education', 'E-commerce', 'Retail', 'Manufacturing', 'Automotive',
  'Telecommunications', 'Media & Entertainment', 'Consumer Goods', 'Food & Beverage', 'Agriculture', 'Energy & Utilities', 'Construction',
  'Real Estate', 'Logistics & Supply Chain', 'Transportation', 'Hospitality & Tourism', 'Consulting', 'Professional Services',
  'Government & Public Administration', 'Non-Profit Organizations', 'Aerospace & Defense', 'Chemicals', 'Mining', 'Environmental Services',
  'Human Resources', 'Legal Services', 'Cybersecurity', 'Data Analytics & Artificial Intelligence', 'BPO & KPO', 'Other Industries',
  // Further industries
  'Accounting & Audit', 'Architecture & Design', 'Aviation', 'Apparel & Fashion', 'Beauty & Cosmetics', 'Blockchain & Crypto',
  'Building Materials', 'Business Intelligence', 'Capital Markets', 'Clinical Research', 'Cloud Computing', 'Computer Hardware',
  'Computer Networking', 'Consumer Electronics', 'Customer Experience', 'Dairy', 'Defense & Space', 'Design', 'Digital Marketing',
  'E-learning', 'Electrical & Electronic Manufacturing', 'Electric Vehicles', 'Events Services', 'Facilities Services',
  'Fieldwork & Data Collection', 'Fintech', 'Fitness & Wellness', 'FMCG', 'Furniture', 'Gaming', 'Gems & Jewellery', 'Healthtech',
  'Higher Education', 'Hospitals & Clinics', 'Import & Export', 'Industrial Automation', 'Internet', 'Investment Banking',
  'Investment Management', 'Law Enforcement', 'Leisure & Travel', 'Machinery', 'Maritime & Shipping', 'Medical Devices',
  'Mental Health Care', 'Music', 'Nanotechnology', 'Oil & Gas', 'Online Media', 'Outsourcing & Offshoring', 'Packaging & Containers',
  'Panel & Survey Platforms', 'Paper & Forest Products', 'Philanthropy', 'Photography', 'Plastics', 'Printing & Publishing',
  'Public Relations & Communications', 'Railways', 'Recruitment & Staffing', 'Renewable Energy', 'Research Services', 'Restaurants',
  'Robotics', 'SaaS', 'Security & Investigations', 'Semiconductors', 'Social Research', 'Sports', 'Steel & Metals', 'Textiles',
  'Think Tanks', 'Tobacco', 'Translation & Localization', 'Veterinary', 'Warehousing', 'Waste Management', 'Water Supply',
  'Wholesale', 'Wine & Spirits',
];

export const SEED_BUSINESS_CATEGORIES: readonly string[] = [
  'B2B', 'B2C', 'B2B2C', 'D2C', 'B2G', 'C2C', 'Enterprise', 'Startup', 'Small Business', 'Medium Business', 'Large Enterprise', 'Government',
  'Non-Profit', 'Service Provider', 'Manufacturer', 'Distributor', 'Wholesaler', 'Retailer', 'Consultancy', 'Agency', 'Research Organization',
  'Technology Provider', 'Marketplace', 'Reseller', 'Franchise', 'Other',
];

export const SEED_COMPANY_TYPES: readonly string[] = [
  'Private Limited Company', 'Public Limited Company', 'Limited Liability Partnership', 'Partnership Firm', 'Sole Proprietorship',
  'One Person Company', 'Government Organization', 'Public Sector Enterprise', 'Non-Profit Organization', 'Trust', 'Society', 'Startup',
  'Holding Company', 'Subsidiary', 'Branch Office', 'Cooperative', 'Educational Institution', 'Joint Venture', 'Other',
  // The types the earlier form offered, so companies saved with them stay in the list.
  'Private company', 'Public company', 'Partnership', 'Government agency', 'Non-profit', 'Self-employed',
];

/** Employee-size ranges with the head counts they cover (max null = no upper limit). */
export const SEED_COMPANY_SIZES: readonly { name: string; min: number; max: number | null }[] = [
  { name: '1 Employee', min: 1, max: 1 },
  { name: '2–10 Employees', min: 2, max: 10 },
  { name: '11–50 Employees', min: 11, max: 50 },
  { name: '51–100 Employees', min: 51, max: 100 },
  { name: '101–200 Employees', min: 101, max: 200 },
  { name: '201–500 Employees', min: 201, max: 500 },
  { name: '501–1,000 Employees', min: 501, max: 1000 },
  { name: '1,001–5,000 Employees', min: 1001, max: 5000 },
  { name: '5,001–10,000 Employees', min: 5001, max: 10000 },
  { name: '10,001–50,000 Employees', min: 10001, max: 50000 },
  { name: '50,001–100,000 Employees', min: 50001, max: 100000 },
  { name: '100,000+ Employees', min: 100001, max: null },
];

/** Departments and the designations that belong to each (a designation may belong to several departments). */
export const SEED_DEPARTMENTS: readonly { name: string; designations: readonly string[] }[] = [
  { name: 'Sales', designations: ['Sales Executive', 'Senior Sales Executive', 'Inside Sales Representative', 'Account Executive', 'Key Account Manager', 'Sales Manager', 'Senior Sales Manager', 'Regional Sales Manager', 'Area Sales Manager', 'Sales Director', 'Head of Sales', 'Vice President of Sales', 'Chief Sales Officer'] },
  { name: 'Business Development', designations: ['Business Development Executive', 'Senior Business Development Executive', 'Business Development Associate', 'Business Development Manager', 'Senior Business Development Manager', 'Assistant Vice President', 'Vice President', 'Director of Business Development', 'Head of Business Development', 'Head of Sales', 'Chief Business Officer', 'Chief Revenue Officer'] },
  { name: 'Marketing', designations: ['Marketing Executive', 'Marketing Coordinator', 'Marketing Manager', 'Digital Marketing Manager', 'Performance Marketing Specialist', 'Content Marketing Manager', 'SEO Specialist', 'Social Media Manager', 'Product Marketing Manager', 'Brand Manager', 'Marketing Director', 'Head of Marketing', 'Chief Marketing Officer'] },
  { name: 'Market Research', designations: ['Research Executive', 'Research Analyst', 'Senior Research Analyst', 'Quantitative Research Manager', 'Qualitative Research Manager', 'Research Manager', 'Senior Research Manager', 'Associate Director', 'Research Director', 'Head of Research', 'Chief Research Officer'] },
  { name: 'Research & Insights', designations: ['Insights Analyst', 'Research Analyst', 'Senior Research Analyst', 'Research Executive', 'Research Manager', 'Senior Research Manager', 'Insights Manager', 'Consumer Insights Manager', 'Insights Director', 'Research Director', 'Head of Research', 'Head of Insights', 'Chief Research Officer'] },
  { name: 'Operations', designations: ['Operations Executive', 'Operations Analyst', 'Operations Manager', 'Senior Operations Manager', 'General Manager', 'Director of Operations', 'Head of Operations', 'Vice President of Operations', 'Chief Operating Officer'] },
  { name: 'Project Management', designations: ['Project Coordinator', 'Project Executive', 'Project Associate', 'Project Manager', 'Senior Project Manager', 'Program Manager', 'Portfolio Manager', 'PMO Lead', 'Head of Project Management', 'Director of Operations', 'Director of Project Management'] },
  { name: 'Human Resources', designations: ['HR Executive', 'HR Generalist', 'HR Coordinator', 'Talent Acquisition Specialist', 'Recruiter', 'Payroll Specialist', 'HR Manager', 'Senior HR Manager', 'HR Business Partner', 'Learning & Development Manager', 'HR Director', 'Head of HR', 'Chief Human Resources Officer'] },
  { name: 'Finance & Accounts', designations: ['Accounts Executive', 'Accountant', 'Senior Accountant', 'Financial Analyst', 'Accounts Manager', 'Finance Manager', 'Financial Controller', 'Finance Director', 'Head of Finance', 'Chief Financial Officer'] },
  { name: 'Information Technology', designations: ['IT Executive', 'IT Support Engineer', 'System Administrator', 'Network Engineer', 'IT Manager', 'IT Director', 'Head of IT', 'Chief Information Officer', 'Chief Technology Officer'] },
  { name: 'Software Development', designations: ['Software Developer', 'Software Engineer', 'Senior Software Engineer', 'Full Stack Developer', 'Frontend Developer', 'Backend Developer', 'Mobile Developer', 'DevOps Engineer', 'Technical Lead', 'Software Architect', 'Engineering Manager', 'Technical Director', 'Vice President of Engineering', 'Chief Technology Officer'] },
  { name: 'Data Analytics', designations: ['Data Analyst', 'Senior Data Analyst', 'Business Analyst', 'BI Developer', 'Analytics Manager', 'Head of Analytics', 'Chief Data Officer'] },
  { name: 'Data Science', designations: ['Data Scientist', 'Senior Data Scientist', 'Machine Learning Engineer', 'AI Engineer', 'Data Engineer', 'Lead Data Scientist', 'Head of Data Science', 'Chief Data Officer'] },
  { name: 'Engineering', designations: ['Engineer', 'Senior Engineer', 'Design Engineer', 'Mechanical Engineer', 'Electrical Engineer', 'Civil Engineer', 'Engineering Manager', 'Head of Engineering', 'Chief Engineer'] },
  { name: 'Quality Assurance', designations: ['QA Executive', 'QA Analyst', 'QA Engineer', 'Test Engineer', 'Senior QA Engineer', 'QA Lead', 'QA Manager', 'Head of Quality'] },
  { name: 'Quality Control', designations: ['QC Executive', 'QC Analyst', 'QC Inspector', 'QC Manager', 'Head of Quality'] },
  { name: 'Customer Support', designations: ['Customer Support Executive', 'Customer Service Representative', 'Technical Support Engineer', 'Customer Support Team Lead', 'Customer Support Manager', 'Head of Customer Support', 'Chief Customer Officer'] },
  { name: 'Client Servicing', designations: ['Client Servicing Executive', 'Account Manager', 'Client Servicing Manager', 'Client Partner', 'Customer Success Manager', 'Head of Client Servicing', 'Chief Customer Officer'] },
  { name: 'Procurement', designations: ['Procurement Executive', 'Buyer', 'Senior Buyer', 'Purchase Manager', 'Procurement Manager', 'Category Manager', 'Head of Procurement', 'Chief Procurement Officer'] },
  { name: 'Vendor Management', designations: ['Vendor Management Executive', 'Vendor Coordinator', 'Vendor Manager', 'Partner Manager', 'Supplier Relationship Manager', 'Head of Vendor Management'] },
  { name: 'Administration', designations: ['Office Assistant', 'Administrative Executive', 'Executive Assistant', 'Office Manager', 'Administration Manager', 'Head of Administration'] },
  { name: 'Legal & Compliance', designations: ['Legal Executive', 'Legal Counsel', 'Compliance Officer', 'Company Secretary', 'Legal Manager', 'Compliance Manager', 'Data Protection Officer', 'General Counsel', 'Chief Compliance Officer', 'Chief Legal Officer'] },
  { name: 'Product Management', designations: ['Associate Product Manager', 'Product Analyst', 'Product Owner', 'Product Manager', 'Senior Product Manager', 'Group Product Manager', 'Director of Product', 'Head of Product', 'Vice President of Product', 'Chief Product Officer'] },
  { name: 'Design', designations: ['Graphic Designer', 'UI Designer', 'UX Designer', 'Product Designer', 'Visual Designer', 'Senior Designer', 'Design Lead', 'Creative Director', 'Head of Design'] },
  { name: 'Strategy', designations: ['Strategy Analyst', 'Strategy Associate', 'Strategy Manager', 'Corporate Development Manager', 'Director of Strategy', 'Head of Strategy', 'Chief Strategy Officer'] },
  { name: 'Corporate Communications', designations: ['Communications Executive', 'PR Executive', 'Communications Manager', 'PR Manager', 'Internal Communications Manager', 'Head of Communications', 'Chief Communications Officer'] },
  { name: 'Supply Chain', designations: ['Supply Chain Executive', 'Logistics Coordinator', 'Supply Chain Analyst', 'Logistics Manager', 'Warehouse Manager', 'Supply Chain Manager', 'Head of Supply Chain'] },
  { name: 'Healthcare Research', designations: ['Healthcare Research Executive', 'Healthcare Research Analyst', 'Clinical Research Associate', 'Healthcare Research Manager', 'Medical Affairs Manager', 'Healthcare Research Director', 'Head of Healthcare Research'] },
  { name: 'Survey Programming', designations: ['Survey Programmer', 'Senior Survey Programmer', 'Data Processing Executive', 'Data Processing Analyst', 'Survey Programming Lead', 'Survey Programming Manager', 'Head of Survey Programming'] },
  { name: 'Field Operations', designations: ['Field Executive', 'Field Coordinator', 'Field Supervisor', 'Field Manager', 'Senior Field Manager', 'Head of Field Operations'] },
  { name: 'Panel Management', designations: ['Panel Executive', 'Panel Analyst', 'Panel Manager', 'Community Manager', 'Head of Panel'] },
  { name: 'Partnerships & Alliances', designations: ['Partnerships Executive', 'Partnerships Manager', 'Alliance Manager', 'Channel Manager', 'Director of Partnerships', 'Head of Partnerships'] },
  { name: 'Medical & Clinical', designations: ['Doctor', 'Medical Officer', 'Nurse', 'Pharmacist', 'Clinical Specialist', 'Medical Director', 'Chief Medical Officer'] },
  { name: 'Manufacturing & Production', designations: ['Production Executive', 'Production Supervisor', 'Plant Engineer', 'Production Manager', 'Plant Manager', 'Head of Manufacturing'] },
  { name: 'Security', designations: ['Security Analyst', 'Information Security Engineer', 'Security Architect', 'Security Manager', 'Head of Security', 'Chief Information Security Officer'] },
  { name: 'Management & Leadership', designations: ['Founder', 'Co-Founder', 'Owner', 'Partner', 'Managing Partner', 'Director', 'Managing Director', 'Executive Director', 'President', 'Chief Executive Officer', 'Chairman', 'Board Member', 'Vice President', 'Senior Vice President', 'Executive Vice President', 'Assistant Vice President', 'General Manager', 'Deputy General Manager', 'Assistant General Manager', 'Head of Department'] },
  // Kunal's common grades (2026-12-10, ADR 0151): designations every department uses.
  { name: 'Other', designations: ['Consultant', 'Advisor', 'Intern', 'Trainee', 'Associate', 'Specialist', 'Senior Manager', 'Manager', 'Assistant Manager', 'Team Leader', 'Supervisor', 'Senior Executive', 'Executive', 'Officer', 'Analyst', 'Coordinator', 'Administrator'] },
];

/**
 * Other names of designations, as people write them, and the designation each one means (the old "job titles",
 * merged into designations as their other names in ADR 0151). Matching treats each as its designation.
 */
export const SEED_JOB_TITLES: readonly { name: string; designation: string }[] = [
  { name: 'BDE', designation: 'Business Development Executive' },
  { name: 'BDM', designation: 'Business Development Manager' },
  { name: 'Sr. BDM', designation: 'Senior Business Development Manager' },
  { name: 'Head of BD', designation: 'Head of Business Development' },
  { name: 'Director Business Development', designation: 'Director of Business Development' },
  { name: 'Business Development Director', designation: 'Director of Business Development' },
  { name: 'VP Sales', designation: 'Vice President of Sales' },
  { name: 'Sales Head', designation: 'Head of Sales' },
  { name: 'CRO', designation: 'Chief Revenue Officer' },
  { name: 'CBO', designation: 'Chief Business Officer' },
  { name: 'CMO', designation: 'Chief Marketing Officer' },
  { name: 'Marketing Head', designation: 'Head of Marketing' },
  { name: 'PM', designation: 'Project Manager' },
  { name: 'Sr. Project Manager', designation: 'Senior Project Manager' },
  { name: 'Project Lead', designation: 'Project Manager' },
  { name: 'Programme Manager', designation: 'Program Manager' },
  { name: 'Research Head', designation: 'Head of Research' },
  { name: 'Sr. Research Manager', designation: 'Senior Research Manager' },
  { name: 'HRBP', designation: 'HR Business Partner' },
  { name: 'CHRO', designation: 'Chief Human Resources Officer' },
  { name: 'CFO', designation: 'Chief Financial Officer' },
  { name: 'CTO', designation: 'Chief Technology Officer' },
  { name: 'CIO', designation: 'Chief Information Officer' },
  { name: 'CEO', designation: 'Chief Executive Officer' },
  { name: 'COO', designation: 'Chief Operating Officer' },
  { name: 'CPO', designation: 'Chief Product Officer' },
  { name: 'CISO', designation: 'Chief Information Security Officer' },
  { name: 'MD', designation: 'Managing Director' },
  { name: 'Founder & CEO', designation: 'Chief Executive Officer' },
  { name: 'Co-founder & CEO', designation: 'Chief Executive Officer' },
  { name: 'Ops Manager', designation: 'Operations Manager' },
  { name: 'Head of Ops', designation: 'Head of Operations' },
  { name: 'SDE', designation: 'Software Developer' },
  { name: 'Tech Lead', designation: 'Technical Lead' },
  { name: 'QA Lead', designation: 'QA Lead' },
  { name: 'CSM', designation: 'Customer Success Manager' },
  { name: 'KAM', designation: 'Key Account Manager' },
  { name: 'AVP', designation: 'Assistant Vice President' },
  { name: 'VP', designation: 'Vice President' },
];

/**
 * Email patterns: the part before @, with placeholders. {first} {last} {middle} {f} {l} (initials; {firstinitial}
 * and {lastinitial} are the same) and {fullname} (first and last together).
 */
export const SEED_EMAIL_PATTERNS: readonly { name: string; pattern: string }[] = [
  { name: 'first.last', pattern: '{first}.{last}' },
  { name: 'first', pattern: '{first}' },
  { name: 'firstinitiallastname', pattern: '{f}{last}' },
  { name: 'firstinitial.last', pattern: '{f}.{last}' },
  { name: 'firstlast', pattern: '{first}{last}' },
  { name: 'last.first', pattern: '{last}.{first}' },
  { name: 'lastnamefirstinitial', pattern: '{last}{f}' },
  { name: 'first_last', pattern: '{first}_{last}' },
  { name: 'first-last', pattern: '{first}-{last}' },
  { name: 'firstlastinitial', pattern: '{first}{l}' },
  { name: 'first.lastinitial', pattern: '{first}.{l}' },
  { name: 'last', pattern: '{last}' },
  { name: 'lastfirst', pattern: '{last}{first}' },
  { name: 'last_first', pattern: '{last}_{first}' },
  { name: 'last.firstinitial', pattern: '{last}.{f}' },
  { name: 'firstinitial_last', pattern: '{f}_{last}' },
  { name: 'firstinitiallastinitial', pattern: '{f}{l}' },
  { name: 'first.middle.last', pattern: '{first}.{middle}.{last}' },
];
