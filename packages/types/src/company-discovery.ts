import { z } from 'zod';
import { GEO_COUNTRY_FACTS } from './geo-zones';
import { COMPANY_SIZES, type CompanySize } from './prospects';

/*
 * Company Discovery (ADR 0119). Finds companies that are not in the CRM yet, from free public sources only, and only
 * when they match the words a person chose: industries, services or segments, places, size, founding year and
 * keywords. No AI and no paid provider. Rule-based: a company is kept only when its own text (name, description,
 * industry, or the search result's title and snippet) contains at least one of the person's words.
 *
 * Every company found is saved in the profile's backlog, so a search that finds 100 serves the next days too. The page
 * shows 20 at a time; Convert creates the company (the usual auto-fill then fills its details) and Not relevant hides
 * it for good. Companies already in the CRM, or found before by anyone in the organisation, are never shown again.
 */

// ─── Sources ───

export const DISCOVERY_SOURCES = ['wikidata', 'gleif', 'osm', 'searxng', 'google'] as const;
export type DiscoverySource = (typeof DISCOVERY_SOURCES)[number];

export interface DiscoverySourceDef {
  key: DiscoverySource;
  label: string;
  description: string;
  /** The most look-ups a day the free service allows (or that is polite to send it). */
  maxPerDay: number;
  /** Look-ups a day until someone changes it. */
  defaultPerDay: number;
  /** Needs a key or address in Discovery settings before it can be used. */
  needsSetup: boolean;
  /** Gives a website for every company it finds. */
  websites: boolean;
}

export const DISCOVERY_SOURCE_DEFS: readonly DiscoverySourceDef[] = [
  { key: 'wikidata', label: 'Wikidata', description: 'Free, open knowledge base of companies with their industry, country, head office, founding year, head count and official website. No key needed.', maxPerDay: 2000, defaultPerDay: 500, needsSetup: false, websites: true },
  { key: 'gleif', label: 'GLEIF company register', description: 'The free global register of legal entities (LEI): official names, countries and cities. It holds no websites, so it is used only when the profile allows companies without a website. No key needed.', maxPerDay: 2000, defaultPerDay: 300, needsSetup: false, websites: false },
  { key: 'osm', label: 'OpenStreetMap', description: 'Free map data: offices, clinics, labs and other businesses with their website, in the cities or states you choose. No key needed.', maxPerDay: 300, defaultPerDay: 100, needsSetup: false, websites: true },
  { key: 'searxng', label: 'Web search (SearXNG)', description: 'Your own free SearXNG search server, which asks Google, Bing, DuckDuckGo and others for you. Runs next to SampForce; add its address in settings.', maxPerDay: 1000, defaultPerDay: 200, needsSetup: true, websites: true },
  { key: 'google', label: 'Google Programmable Search', description: 'Google’s free search API (100 searches a day). Google no longer gives new keys and ends the service on 1 January 2027; use it only with a key you already have.', maxPerDay: 100, defaultPerDay: 100, needsSetup: true, websites: true },
];

export const DISCOVERY_SOURCE_BY_KEY: Record<DiscoverySource, DiscoverySourceDef> = Object.fromEntries(DISCOVERY_SOURCE_DEFS.map((s) => [s.key, s])) as Record<DiscoverySource, DiscoverySourceDef>;

/** New companies one person may receive a day, whatever the sources allow. */
export const DISCOVERY_DAILY_COMPANIES = { min: 20, default: 100, max: 2000 } as const;
/** Companies shown at once, and the most one search adds. */
export const DISCOVERY_PAGE = 20;
/** A background search refills a profile whose backlog falls below this. */
export const DISCOVERY_REFILL_BELOW = 20;

// ─── Ready-made filter options ───

/** Industries, each with the words that count as a match for it. */
export const DISCOVERY_INDUSTRIES: readonly { label: string; words: readonly string[] }[] = [
  { label: 'Accounting & Audit', words: ['accounting', 'audit', 'chartered accountants', 'tax'] },
  { label: 'Advertising & Marketing', words: ['advertising', 'marketing agency', 'digital marketing', 'media agency', 'brand'] },
  { label: 'Agriculture', words: ['agriculture', 'agri', 'farming', 'agritech', 'crop'] },
  { label: 'Architecture & Design', words: ['architecture', 'architects', 'interior design', 'design studio'] },
  { label: 'Artificial Intelligence & Data', words: ['artificial intelligence', 'machine learning', 'data analytics', 'big data', 'ai'] },
  { label: 'Automotive', words: ['automotive', 'automobile', 'car', 'vehicle', 'auto parts'] },
  { label: 'Aviation & Aerospace', words: ['aviation', 'aerospace', 'airline', 'aircraft'] },
  { label: 'Banking', words: ['bank', 'banking'] },
  { label: 'Batteries & Energy Storage', words: ['battery', 'batteries', 'energy storage', 'lithium'] },
  { label: 'Beauty & Cosmetics', words: ['beauty', 'cosmetics', 'skincare', 'personal care'] },
  { label: 'Beverages & Alcohol', words: ['brewery', 'distillery', 'winery', 'wine', 'spirits', 'beer'] },
  { label: 'Biotechnology', words: ['biotechnology', 'biotech', 'life sciences', 'biopharma'] },
  { label: 'Blockchain & Crypto', words: ['blockchain', 'crypto', 'cryptocurrency', 'web3'] },
  { label: 'Business Process Outsourcing (BPO)', words: ['bpo', 'business process outsourcing', 'call centre', 'call center', 'contact centre', 'contact center', 'kpo'] },
  { label: 'Chemicals', words: ['chemical', 'chemicals', 'specialty chemicals'] },
  { label: 'Clinical Research (CRO)', words: ['clinical research', 'contract research', 'cro', 'clinical trial'] },
  { label: 'Construction', words: ['construction', 'contractor', 'infrastructure', 'engineering'] },
  { label: 'Consulting', words: ['consulting', 'consultancy', 'advisory', 'consultants'] },
  { label: 'Consumer Goods (FMCG)', words: ['fmcg', 'consumer goods', 'consumer products', 'cpg', 'personal care', 'household products'] },
  { label: 'Coworking & Office Space', words: ['coworking', 'co-working', 'office space', 'shared office'] },
  { label: 'Customer Experience (CX)', words: ['customer experience', 'cx', 'customer feedback', 'voice of the customer'] },
  { label: 'Cybersecurity', words: ['cybersecurity', 'cyber security', 'information security', 'security'] },
  { label: 'Data & Business Intelligence', words: ['business intelligence', 'market intelligence', 'data provider', 'data services', 'analytics'] },
  { label: 'Defence', words: ['defence', 'defense', 'military'] },
  { label: 'Dental', words: ['dental', 'dentist', 'dentistry', 'orthodontic'] },
  { label: 'Design & Creative Agencies', words: ['creative agency', 'branding agency', 'graphic design', 'design agency'] },
  { label: 'Diagnostics & Laboratories', words: ['diagnostic', 'diagnostics', 'laboratory', 'pathology', 'lab testing'] },
  { label: 'Digital Health', words: ['digital health', 'healthtech', 'telemedicine', 'telehealth'] },
  { label: 'Digital Marketing', words: ['digital marketing', 'online marketing', 'performance marketing', 'social media marketing', 'seo', 'search engine optimisation', 'search engine optimization', 'ppc', 'content marketing'] },
  { label: 'E-commerce', words: ['e-commerce', 'ecommerce', 'online store', 'marketplace', 'online shopping'] },
  { label: 'EdTech', words: ['edtech', 'e-learning', 'online learning', 'online courses'] },
  { label: 'Education', words: ['education', 'school', 'university', 'college', 'edtech', 'training', 'learning'] },
  { label: 'Elderly Care', words: ['elderly care', 'senior care', 'aged care', 'nursing home', 'home care'] },
  { label: 'Electric Vehicles', words: ['electric vehicle', 'electric vehicles', 'ev', 'ev charging', 'e-mobility'] },
  { label: 'Electrical Equipment', words: ['electrical equipment', 'electrical', 'switchgear', 'cables', 'transformers'] },
  { label: 'Electronics & Semiconductors', words: ['electronics', 'semiconductor', 'chips', 'electronic components'] },
  { label: 'Energy', words: ['energy', 'power', 'electricity', 'utility'] },
  { label: 'Engineering Services', words: ['engineering services', 'engineering', 'design engineering'] },
  { label: 'Entertainment & Gaming', words: ['entertainment', 'gaming', 'games', 'film', 'music', 'esports'] },
  { label: 'Environmental Services & ESG', words: ['environmental', 'sustainability', 'esg', 'climate', 'carbon'] },
  { label: 'Event Management', words: ['event management', 'events', 'conferences', 'exhibitions', 'trade shows'] },
  { label: 'Facility Management', words: ['facility management', 'facilities management', 'cleaning services'] },
  { label: 'Film & Video Production', words: ['video production', 'film production', 'animation', 'post production'] },
  { label: 'Finance', words: ['finance', 'financial', 'nbfc', 'capital', 'investment', 'credit'] },
  { label: 'Financial Services', words: ['financial services', 'finance', 'fintech', 'investment', 'asset management', 'wealth'] },
  { label: 'Fintech', words: ['fintech', 'payments', 'digital payments', 'lending'] },
  { label: 'Food & Beverage', words: ['food', 'beverage', 'beverages', 'drinks', 'dairy', 'snacks'] },
  { label: 'Furniture & Home Decor', words: ['furniture', 'home decor', 'home furnishing', 'interiors'] },
  { label: 'Government & Public Sector', words: ['government', 'public sector', 'ministry', 'municipal'] },
  { label: 'Hardware & Devices', words: ['hardware', 'devices', 'computers', 'consumer electronics'] },
  { label: 'Healthcare', words: ['healthcare', 'health care', 'hospital', 'medical', 'clinic', 'health'] },
  { label: 'Home Services', words: ['home services', 'plumbing', 'electrician', 'pest control', 'home repair'] },
  { label: 'Hospitals & Clinics', words: ['hospital', 'clinic', 'multispeciality', 'medical centre', 'medical center'] },
  { label: 'Human Resources & Staffing', words: ['human resources', 'staffing', 'recruitment', 'hr services', 'talent'] },
  { label: 'Import & Export', words: ['import', 'export', 'exporter', 'importer', 'trading company'] },
  { label: 'Industrial Machinery', words: ['machinery', 'machines', 'industrial equipment', 'machine tools'] },
  { label: 'Information Technology', words: ['information technology', 'it services', 'software', 'technology'] },
  { label: 'Insurance', words: ['insurance', 'insurer', 'reinsurance'] },
  { label: 'Internet & Online Services', words: ['internet', 'online services', 'web services', 'online platform'] },
  { label: 'Internet of Things (IoT)', words: ['iot', 'internet of things', 'smart devices', 'connected devices'] },
  { label: 'Investment Banking', words: ['investment bank', 'investment banking', 'mergers and acquisitions', 'capital markets'] },
  { label: 'IT Services & Outsourcing', words: ['it services', 'it outsourcing', 'managed services', 'it consulting', 'systems integrator', 'it solutions', 'software development'] },
  { label: 'Legal Services', words: ['law firm', 'legal', 'lawyers', 'attorneys', 'advocates'] },
  { label: 'Logistics & Transport', words: ['logistics', 'transport', 'shipping', 'freight', 'supply chain', 'courier'] },
  { label: 'Luxury & Fashion', words: ['luxury', 'fashion', 'designer', 'jewellery', 'jewelry'] },
  { label: 'Management Consulting', words: ['management consulting', 'strategy consulting', 'business consulting'] },
  { label: 'Manufacturing', words: ['manufacturing', 'manufacturer', 'industrial', 'factory'] },
  { label: 'Market Research', words: ['market research', 'marketing research', 'consumer research', 'research agency', 'fieldwork', 'survey', 'insights'] },
  { label: 'Media & Publishing', words: ['media', 'publishing', 'publisher', 'broadcasting', 'news'] },
  { label: 'Medical Devices', words: ['medical device', 'medtech', 'diagnostics', 'medical equipment'] },
  { label: 'Mental Health', words: ['mental health', 'therapy', 'counselling', 'counseling', 'psychiatry'] },
  { label: 'Microfinance', words: ['microfinance', 'microcredit', 'micro finance'] },
  { label: 'Mining & Metals', words: ['mining', 'metals', 'steel', 'aluminium', 'minerals'] },
  { label: 'Non-profit & NGOs', words: ['non-profit', 'nonprofit', 'ngo', 'charity', 'foundation'] },
  { label: 'Nutrition & Supplements', words: ['nutrition', 'supplements', 'nutraceutical', 'vitamins'] },
  { label: 'Oil & Gas', words: ['oil', 'gas', 'petroleum', 'refinery'] },
  { label: 'Packaging', words: ['packaging', 'containers', 'labels'] },
  { label: 'Paper & Pulp', words: ['paper', 'pulp', 'tissue'] },
  { label: 'Pharmaceuticals', words: ['pharmaceutical', 'pharma', 'drug', 'medicines'] },
  { label: 'Photography', words: ['photography', 'photographer', 'photo studio'] },
  { label: 'Plastics & Rubber', words: ['plastics', 'plastic', 'rubber', 'polymers'] },
  { label: 'Printing', words: ['printing', 'print', 'printers'] },
  { label: 'Property Management', words: ['property management', 'facility services', 'estate management'] },
  { label: 'Public Opinion & Polling', words: ['polling', 'public opinion', 'opinion research', 'election survey'] },
  { label: 'Public Relations', words: ['public relations', 'pr agency', 'communications agency', 'media relations'] },
  { label: 'Railways', words: ['railway', 'railways', 'rail', 'metro rail'] },
  { label: 'Real Estate', words: ['real estate', 'property', 'realty', 'developer'] },
  { label: 'Renewable Energy', words: ['renewable', 'solar', 'wind energy', 'clean energy', 'green energy'] },
  { label: 'Restaurants & Food Service', words: ['restaurant', 'restaurants', 'catering', 'food service', 'qsr', 'cafe'] },
  { label: 'Retail', words: ['retail', 'retailer', 'stores', 'supermarket'] },
  { label: 'Robotics & Automation', words: ['robotics', 'robots', 'industrial automation', 'automation'] },
  { label: 'Security Services', words: ['security services', 'guarding', 'surveillance'] },
  { label: 'Shipping & Maritime', words: ['shipping', 'maritime', 'port', 'shipbuilding', 'marine'] },
  { label: 'Social Media & Influencers', words: ['social media', 'influencer', 'creator economy'] },
  { label: 'Software & SaaS', words: ['software', 'saas', 'cloud', 'platform', 'app'] },
  { label: 'Sports & Fitness', words: ['sports', 'fitness', 'gym', 'athletic'] },
  { label: 'Telecommunications', words: ['telecommunications', 'telecom', 'mobile network', 'broadband'] },
  { label: 'Textiles & Apparel', words: ['textile', 'apparel', 'garment', 'fashion', 'clothing'] },
  { label: 'Translation & Localisation', words: ['translation', 'localization', 'localisation', 'interpreting', 'language services'] },
  { label: 'Travel & Hospitality', words: ['travel', 'hospitality', 'hotel', 'tourism', 'resort'] },
  { label: 'Venture Capital & Private Equity', words: ['venture capital', 'private equity', 'vc fund', 'investment firm'] },
  { label: 'Veterinary & Animal Health', words: ['veterinary', 'animal health', 'pet'] },
  { label: 'Water & Waste Management', words: ['water treatment', 'waste management', 'recycling', 'wastewater'] },
  { label: 'Wholesale & Distribution', words: ['wholesale', 'wholesaler', 'distributor', 'distribution'] },
];

/** Services or segments, grouped by area. Each is searched as a phrase and matched as its own words. */
export const DISCOVERY_SERVICES: readonly string[] = [
  // Research & insights
  'Market Research', 'Quantitative Research', 'Qualitative Research', 'Online Surveys', 'Online Panels',
  'Panel Provider', 'B2B Research', 'Consumer Research', 'Brand Research', 'Advertising Research',
  'Customer Experience (CX)', 'Customer Satisfaction Surveys', 'Employee Surveys', 'UX Research', 'Usability Testing',
  'Focus Groups', 'In-depth Interviews', 'CATI', 'CAPI', 'CAWI', 'Face-to-face Interviews', 'Mystery Shopping',
  'Data Collection', 'Fieldwork', 'Data Processing', 'Survey Programming', 'Recruitment for Research',
  'Social Listening', 'Competitive Intelligence', 'Secondary Research', 'Desk Research', 'Syndicated Research',
  'Industry Reports', 'Opinion Polls', 'Political Polling', 'Sensory Testing', 'Product Testing', 'Concept Testing',
  'Pricing Research', 'Segmentation', 'Shopper Research', 'Retail Audits', 'Media Research', 'Audience Measurement',
  'Ethnography', 'Eye Tracking', 'Neuromarketing', 'Online Communities', 'Market Sizing', 'Feasibility Studies',
  'Trade Research', 'Business Research', 'Academic Research', 'Social Research', 'Public Policy Research',
  'Election Research',
  // Healthcare & life sciences
  'Healthcare Research', 'Medical Market Research', 'Pharma Market Research', 'Patient Research', 'Physician Surveys',
  'Clinical Research', 'Clinical Trials', 'Real World Evidence', 'Health Economics', 'Market Access',
  'Medical Communications', 'Medical Writing', 'Pharmacovigilance', 'Regulatory Affairs', 'Diagnostics Lab',
  'Telemedicine', 'Hospital Chain', 'Medical Devices', 'Health Insurance', 'Contract Manufacturing', 'Drug Discovery',
  'Bioinformatics', 'Medical Affairs', 'Patient Support Programs', 'Home Healthcare', 'Medical Tourism', 'Pharmacy',
  'Medical Billing', 'Healthcare IT', 'Medical Imaging',
  // Marketing, media & communications
  'Digital Marketing', 'Search Engine Optimisation (SEO)', 'Pay-per-click Advertising (PPC)', 'Social Media Marketing',
  'Content Marketing', 'Email Marketing', 'Influencer Marketing', 'Performance Marketing', 'Affiliate Marketing',
  'Marketing Automation', 'Branding', 'Creative Services', 'Graphic Design', 'Web Design', 'Video Production',
  'Animation', 'Copywriting', 'Media Buying', 'Media Planning', 'Public Relations', 'Event Management',
  'Trade Shows & Exhibitions', 'Experiential Marketing', 'Promotional Products', 'Out-of-home Advertising',
  'Direct Marketing', 'Lead Generation', 'Telemarketing', 'Loyalty Programs', 'Market Intelligence',
  // Technology & IT
  'IT Services', 'Software Development', 'Custom Software', 'Web Development', 'Mobile App Development',
  'Cloud Services', 'SaaS Products', 'IT Consulting', 'Managed IT Services', 'IT Outsourcing', 'Cybersecurity',
  'Network Services', 'Data Centers', 'Data Analytics', 'Business Intelligence', 'Data Engineering',
  'Artificial Intelligence', 'Machine Learning', 'Automation (RPA)', 'ERP Implementation', 'CRM Implementation',
  'E-commerce Development', 'Quality Assurance & Testing', 'DevOps', 'IT Support', 'Hardware Supply',
  'Systems Integration', 'Internet of Things (IoT)', 'Blockchain Development', 'Game Development', 'AR / VR',
  'Digital Transformation',
  // Finance, legal & professional
  'Management Consulting', 'Strategy Consulting', 'Financial Advisory', 'Accounting', 'Bookkeeping', 'Audit',
  'Tax Advisory', 'Payroll Services', 'Corporate Finance', 'Investment Banking', 'Wealth Management',
  'Asset Management', 'Private Equity', 'Venture Capital', 'Lending', 'Microfinance', 'Payments', 'Insurance Broking',
  'Risk Management', 'Compliance', 'Legal Services', 'Intellectual Property', 'Company Formation', 'Valuation',
  'Due Diligence', 'Debt Collection', 'Credit Rating',
  // People & business services
  'Staffing Services', 'Recruitment', 'Executive Search', 'HR Consulting', 'Training & Development',
  'Corporate Training', 'Outsourcing (BPO)', 'KPO', 'Call Centre Services', 'Customer Support Outsourcing',
  'Back Office Services', 'Translation Services', 'Transcription Services', 'Localisation', 'Document Management',
  'Virtual Assistants', 'Facility Management', 'Security Services', 'Cleaning Services', 'Coworking Spaces',
  'Business Process Consulting', 'Procurement Services',
  // Industry, trade & logistics
  'Manufacturing', 'Engineering Services', 'Industrial Automation', 'Machinery', 'Spare Parts', 'Packaging',
  'Printing', 'Chemicals Supply', 'Raw Materials', 'Wholesale', 'Distribution', 'Import & Export', 'Trading',
  'Logistics', 'Freight Forwarding', 'Warehousing', 'Courier & Delivery', 'Supply Chain Management',
  'Fleet Management', 'Cold Chain', 'Customs Brokerage', 'Quality Inspection', 'Testing & Certification',
  'Maintenance & Repair',
  // Consumer, retail & lifestyle
  'Retail Stores', 'E-commerce', 'Online Marketplace', 'Direct-to-consumer (D2C)', 'FMCG Products', 'Food Products',
  'Beverages', 'Restaurants', 'Catering', 'Food Delivery', 'Hotels', 'Travel Agency', 'Tour Operator',
  'Fitness Centres', 'Beauty Salons', 'Cosmetics', 'Fashion & Apparel', 'Jewellery', 'Furniture', 'Home Improvement',
  'Consumer Electronics', 'Toys', 'Pet Products', 'Sports Goods', 'Entertainment', 'Gaming', 'Music',
  'Film Production', 'Publishing', 'Ticketing',
  // Education
  'Schools', 'Higher Education', 'Online Courses', 'EdTech Platforms', 'Test Preparation', 'Language Training',
  'Vocational Training', 'Study Abroad Consulting', 'Tutoring', 'Education Consulting',
  // Property, energy & infrastructure
  'Construction', 'Real Estate Development', 'Property Management', 'Real Estate Brokerage', 'Architecture',
  'Interior Design', 'Civil Engineering', 'Infrastructure Projects', 'Solar Installation', 'Renewable Energy Projects',
  'Energy Efficiency', 'Power Generation', 'Oil & Gas Services', 'Water Treatment', 'Waste Management', 'Recycling',
  'Environmental Consulting', 'ESG Consulting', 'Telecom Services', 'Electrical Contracting', 'HVAC', 'Plumbing',
  // Agriculture & public sector
  'Agriculture', 'Agritech', 'Food Processing', 'Fisheries', 'Forestry', 'Government Services',
  'Public Sector Consulting', 'NGO Programmes', 'Development Sector', 'CSR Programmes', 'Defence Supplies',
];

/**
 * Who a company serves: its audience or market. Each has the words that count as a match; a profile that names some
 * shows only companies that mention one of them.
 */
export const DISCOVERY_AUDIENCES: readonly { label: string; words: readonly string[] }[] = [
  // Business or consumer
  { label: 'B2B (businesses)', words: ['b2b', 'business to business', 'businesses', 'enterprises', 'corporates', 'companies'] },
  { label: 'B2C (consumers)', words: ['b2c', 'business to consumer', 'consumers', 'customers', 'shoppers', 'households'] },
  { label: 'D2C brands', words: ['d2c', 'direct to consumer', 'dtc'] },
  { label: 'B2G (government)', words: ['b2g', 'government', 'public sector', 'ministries', 'municipalities'] },
  // Company size
  { label: 'Enterprises & large companies', words: ['enterprise', 'enterprises', 'fortune 500', 'large companies', 'multinational', 'multinationals', 'corporates'] },
  { label: 'SMEs & small businesses', words: ['sme', 'smes', 'msme', 'msmes', 'small business', 'small businesses', 'small and medium'] },
  { label: 'Startups', words: ['startup', 'startups', 'start-ups', 'founders', 'entrepreneurs'] },
  // Healthcare
  { label: 'Patients', words: ['patient', 'patients', 'caregivers'] },
  { label: 'Doctors & physicians', words: ['doctor', 'doctors', 'physician', 'physicians', 'hcp', 'hcps', 'healthcare professionals', 'clinicians', 'specialists'] },
  { label: 'Hospitals & healthcare providers', words: ['hospital', 'hospitals', 'healthcare providers', 'clinics', 'health systems'] },
  { label: 'Pharma & life-science companies', words: ['pharma', 'pharmaceutical companies', 'life sciences', 'biotech companies', 'drug makers'] },
  { label: 'Payers & insurers', words: ['payers', 'insurers', 'insurance companies', 'health plans'] },
  // Professions and roles
  { label: 'Marketers & brand teams', words: ['marketers', 'brand managers', 'marketing teams', 'cmos', 'brands', 'advertisers'] },
  { label: 'IT decision makers', words: ['it decision makers', 'itdm', 'ctos', 'cios', 'it leaders', 'developers', 'it teams'] },
  { label: 'HR & people teams', words: ['hr teams', 'hr leaders', 'chros', 'employers', 'recruiters'] },
  { label: 'Finance teams & CFOs', words: ['cfos', 'finance teams', 'accountants', 'finance leaders'] },
  { label: 'C-level executives', words: ['ceos', 'c-suite', 'c-level', 'executives', 'decision makers', 'leaders'] },
  { label: 'Engineers & technical buyers', words: ['engineers', 'technical buyers', 'architects', 'procurement'] },
  { label: 'Lawyers & legal teams', words: ['lawyers', 'law firms', 'legal teams', 'attorneys'] },
  { label: 'Farmers', words: ['farmers', 'growers', 'agri businesses'] },
  // People
  { label: 'Students', words: ['students', 'learners', 'graduates', 'universities', 'schools'] },
  { label: 'Parents & families', words: ['parents', 'families', 'mothers', 'kids', 'children'] },
  { label: 'Young adults & Gen Z', words: ['gen z', 'young adults', 'youth', 'millennials'] },
  { label: 'Women', words: ['women', 'female'] },
  { label: 'Seniors', words: ['seniors', 'elderly', 'older adults', 'retirees'] },
  { label: 'High-net-worth individuals', words: ['hni', 'hnis', 'high net worth', 'affluent', 'wealthy'] },
  { label: 'Travellers', words: ['travellers', 'travelers', 'tourists', 'guests'] },
  { label: 'Gamers', words: ['gamers', 'players', 'esports fans'] },
  { label: 'Pet owners', words: ['pet owners', 'pet parents'] },
  { label: 'Investors', words: ['investors', 'traders', 'shareholders'] },
  { label: 'Job seekers', words: ['job seekers', 'candidates', 'jobseekers'] },
  // Sectors as customers
  { label: 'Retailers', words: ['retailers', 'stores', 'retail chains'] },
  { label: 'Manufacturers', words: ['manufacturers', 'factories', 'oems', 'industrial companies'] },
  { label: 'Banks & financial institutions', words: ['banks', 'financial institutions', 'nbfcs', 'fintechs', 'lenders'] },
  { label: 'Agencies', words: ['agencies', 'ad agencies', 'media agencies', 'research agencies'] },
  { label: 'Research buyers', words: ['research buyers', 'insights teams', 'consumer insights', 'market research buyers'] },
  { label: 'Educational institutions', words: ['schools', 'colleges', 'universities', 'institutes'] },
  { label: 'NGOs & development sector', words: ['ngos', 'non-profits', 'nonprofits', 'foundations', 'development sector'] },
  { label: 'Real estate developers', words: ['developers', 'builders', 'real estate companies'] },
  { label: 'Restaurants & hotels', words: ['restaurants', 'hotels', 'hospitality businesses'] },
  // Reach
  { label: 'Local market', words: ['local', 'city', 'regional'] },
  { label: 'National market', words: ['nationwide', 'pan india', 'national', 'across the country'] },
  { label: 'Global / international', words: ['global', 'international', 'worldwide', 'multinational', 'clients across'] },
  { label: 'Exporters & cross-border', words: ['export', 'exporters', 'cross-border', 'overseas clients'] },
  { label: 'Urban', words: ['urban', 'metro', 'metros', 'cities'] },
  { label: 'Rural', words: ['rural', 'villages', 'tier 2', 'tier 3', 'bharat'] },
];

/** Sizes by head count; a company with no known head count is never dropped for its size. */
export const DISCOVERY_SIZES: readonly CompanySize[] = COMPANY_SIZES;

/** Groups of countries. The UN regions come from the country table; the business groups are listed here. */
export const DISCOVERY_REGION_GROUPS: Readonly<Record<string, readonly string[]>> = {
  'European Union': ['AT', 'BE', 'BG', 'HR', 'CY', 'CZ', 'DK', 'EE', 'FI', 'FR', 'DE', 'GR', 'HU', 'IE', 'IT', 'LV', 'LT', 'LU', 'MT', 'NL', 'PL', 'PT', 'RO', 'SK', 'SI', 'ES', 'SE'],
  'Gulf (GCC)': ['AE', 'SA', 'QA', 'KW', 'BH', 'OM'],
  'Middle East': ['AE', 'SA', 'QA', 'KW', 'BH', 'OM', 'IL', 'JO', 'LB', 'IQ', 'IR', 'TR', 'EG', 'YE', 'SY', 'PS'],
  DACH: ['DE', 'AT', 'CH'],
  Nordics: ['DK', 'FI', 'IS', 'NO', 'SE'],
  Benelux: ['BE', 'NL', 'LU'],
  'North America': ['US', 'CA', 'MX'],
  'Latin America': ['AR', 'BO', 'BR', 'CL', 'CO', 'CR', 'CU', 'DO', 'EC', 'SV', 'GT', 'HN', 'MX', 'NI', 'PA', 'PY', 'PE', 'PR', 'UY', 'VE'],
  APAC: ['AU', 'NZ', 'CN', 'HK', 'TW', 'JP', 'KR', 'SG', 'MY', 'TH', 'ID', 'PH', 'VN', 'IN', 'BD', 'LK', 'PK', 'NP'],
  'South Asia': ['IN', 'PK', 'BD', 'LK', 'NP', 'BT', 'MV', 'AF'],
  'Southeast Asia (ASEAN)': ['SG', 'MY', 'TH', 'ID', 'PH', 'VN', 'MM', 'KH', 'LA', 'BN'],
  'East Asia': ['CN', 'HK', 'TW', 'JP', 'KR', 'MO', 'MN'],
  'Africa': ['DZ', 'AO', 'BW', 'CM', 'CI', 'EG', 'ET', 'GH', 'KE', 'MA', 'MU', 'MZ', 'NA', 'NG', 'RW', 'SN', 'ZA', 'TZ', 'TN', 'UG', 'ZM', 'ZW'],
  'Oceania': ['AU', 'NZ', 'FJ', 'PG'],
  'Western Europe': ['GB', 'IE', 'FR', 'DE', 'NL', 'BE', 'LU', 'CH', 'AT', 'MC', 'LI'],
  'Southern Europe': ['ES', 'PT', 'IT', 'GR', 'MT', 'CY', 'HR', 'SI'],
  'Eastern Europe': ['PL', 'CZ', 'SK', 'HU', 'RO', 'BG', 'UA', 'MD', 'EE', 'LV', 'LT', 'RS'],
  'United Kingdom & Ireland': ['GB', 'IE'],
};

/** The UN's regions of the world ("Southern Asia", "Western Europe"...), from the country table. */
export const DISCOVERY_UN_REGIONS: Readonly<Record<string, readonly string[]>> = (() => {
  const out: Record<string, string[]> = {};
  for (const [code, facts] of Object.entries(GEO_COUNTRY_FACTS)) {
    const sub = facts[1];
    if (sub && sub !== 'Polar') (out[sub] ??= []).push(code);
  }
  return out;
})();

/** Every ready-made region: the business groups first, then the UN regions. */
export const DISCOVERY_REGIONS: readonly string[] = [...Object.keys(DISCOVERY_REGION_GROUPS), ...Object.keys(DISCOVERY_UN_REGIONS).filter((r) => !(r in DISCOVERY_REGION_GROUPS)).sort()];

/** The countries of a region, or none for one this release does not know (a region someone typed). */
export function regionCountries(region: string): readonly string[] {
  return DISCOVERY_REGION_GROUPS[region] ?? DISCOVERY_UN_REGIONS[region] ?? [];
}

/** Common states and provinces of the countries people target most; anything else can be typed. */
export const DISCOVERY_STATES: Readonly<Record<string, readonly string[]>> = {
  IN: ['Andhra Pradesh', 'Assam', 'Bihar', 'Chandigarh', 'Chhattisgarh', 'Delhi', 'Goa', 'Gujarat', 'Haryana', 'Himachal Pradesh', 'Jammu and Kashmir', 'Jharkhand', 'Karnataka', 'Kerala', 'Madhya Pradesh', 'Maharashtra', 'Odisha', 'Punjab', 'Rajasthan', 'Tamil Nadu', 'Telangana', 'Uttar Pradesh', 'Uttarakhand', 'West Bengal'],
  US: ['Alabama', 'Arizona', 'California', 'Colorado', 'Connecticut', 'Delaware', 'Florida', 'Georgia', 'Illinois', 'Indiana', 'Maryland', 'Massachusetts', 'Michigan', 'Minnesota', 'Missouri', 'New Jersey', 'New York', 'North Carolina', 'Ohio', 'Oregon', 'Pennsylvania', 'Tennessee', 'Texas', 'Utah', 'Virginia', 'Washington', 'Wisconsin'],
  CA: ['Alberta', 'British Columbia', 'Manitoba', 'Nova Scotia', 'Ontario', 'Quebec', 'Saskatchewan'],
  AU: ['New South Wales', 'Queensland', 'South Australia', 'Victoria', 'Western Australia', 'Australian Capital Territory', 'Tasmania'],
  GB: ['England', 'Scotland', 'Wales', 'Northern Ireland'],
  DE: ['Baden-Württemberg', 'Bavaria', 'Berlin', 'Hamburg', 'Hesse', 'Lower Saxony', 'North Rhine-Westphalia', 'Saxony'],
  AE: ['Abu Dhabi', 'Dubai', 'Sharjah', 'Ajman', 'Ras Al Khaimah'],
};

/** Main business cities of the countries people target most; anything else can be typed. */
export const DISCOVERY_CITIES: Readonly<Record<string, readonly string[]>> = {
  IN: ['Mumbai', 'Delhi', 'New Delhi', 'Bengaluru', 'Hyderabad', 'Chennai', 'Pune', 'Kolkata', 'Ahmedabad', 'Gurugram', 'Noida', 'Jaipur', 'Chandigarh', 'Kochi', 'Indore', 'Lucknow', 'Coimbatore', 'Vadodara', 'Nagpur', 'Bhubaneswar'],
  US: ['New York', 'Los Angeles', 'Chicago', 'Houston', 'Boston', 'San Francisco', 'Seattle', 'Atlanta', 'Dallas', 'Philadelphia', 'Washington', 'Miami', 'Denver', 'San Diego', 'Austin', 'Minneapolis', 'Phoenix', 'Raleigh', 'Princeton'],
  GB: ['London', 'Manchester', 'Birmingham', 'Leeds', 'Glasgow', 'Edinburgh', 'Bristol', 'Liverpool', 'Cambridge', 'Oxford', 'Reading'],
  CA: ['Toronto', 'Montreal', 'Vancouver', 'Calgary', 'Ottawa', 'Edmonton'],
  AU: ['Sydney', 'Melbourne', 'Brisbane', 'Perth', 'Adelaide', 'Canberra'],
  DE: ['Berlin', 'Munich', 'Frankfurt', 'Hamburg', 'Cologne', 'Düsseldorf', 'Stuttgart', 'Nuremberg'],
  FR: ['Paris', 'Lyon', 'Marseille', 'Toulouse', 'Lille', 'Nice'],
  AE: ['Dubai', 'Abu Dhabi', 'Sharjah'],
  SA: ['Riyadh', 'Jeddah', 'Dammam'],
  SG: ['Singapore'],
  NL: ['Amsterdam', 'Rotterdam', 'The Hague', 'Utrecht', 'Eindhoven'],
  CH: ['Zurich', 'Geneva', 'Basel', 'Lausanne'],
  ES: ['Madrid', 'Barcelona', 'Valencia', 'Seville'],
  IT: ['Milan', 'Rome', 'Turin', 'Bologna'],
  JP: ['Tokyo', 'Osaka', 'Yokohama', 'Nagoya'],
  CN: ['Shanghai', 'Beijing', 'Shenzhen', 'Guangzhou', 'Hangzhou'],
  HK: ['Hong Kong'],
  BR: ['São Paulo', 'Rio de Janeiro', 'Belo Horizonte', 'Brasília'],
  MX: ['Mexico City', 'Guadalajara', 'Monterrey'],
  ZA: ['Johannesburg', 'Cape Town', 'Durban', 'Pretoria'],
  KE: ['Nairobi', 'Mombasa'],
  NG: ['Lagos', 'Abuja'],
  MY: ['Kuala Lumpur', 'Penang', 'Johor Bahru'],
  ID: ['Jakarta', 'Surabaya', 'Bandung'],
  PH: ['Manila', 'Makati', 'Cebu'],
  TH: ['Bangkok'],
  VN: ['Ho Chi Minh City', 'Hanoi'],
  KR: ['Seoul', 'Busan'],
  IE: ['Dublin', 'Cork', 'Galway'],
  BE: ['Brussels', 'Antwerp', 'Ghent'],
  SE: ['Stockholm', 'Gothenburg', 'Malmö'],
  PL: ['Warsaw', 'Kraków', 'Wrocław'],
  TR: ['Istanbul', 'Ankara', 'Izmir'],
  EG: ['Cairo', 'Alexandria'],
  PK: ['Karachi', 'Lahore', 'Islamabad'],
  BD: ['Dhaka', 'Chittagong'],
  LK: ['Colombo'],
  NZ: ['Auckland', 'Wellington', 'Christchurch'],
  IL: ['Tel Aviv', 'Jerusalem', 'Haifa'],
  QA: ['Doha'],
};

// ─── Options people add, rename or hide ───

export const DISCOVERY_OPTION_KINDS = ['industry', 'service', 'audience', 'region', 'state', 'city', 'keyword'] as const;
export type DiscoveryOptionKind = (typeof DISCOVERY_OPTION_KINDS)[number];

export const DISCOVERY_OPTION_KIND_LABELS: Record<DiscoveryOptionKind, string> = {
  industry: 'Industries',
  service: 'Services & segments',
  audience: 'Who they serve',
  region: 'Regions',
  state: 'States & provinces',
  city: 'Cities',
  keyword: 'Keywords',
};

const word = (max: number) => z.string().trim().min(1, 'Enter a value').max(max);

/** Adds an option (`builtIn` empty), or renames or hides a ready-made one (`builtIn` = its original label). */
export const discoveryOptionInputSchema = z.object({
  kind: z.enum(DISCOVERY_OPTION_KINDS),
  label: word(80),
  builtIn: z.string().trim().max(80).nullable().optional(),
  hidden: z.boolean().optional(),
});
export type DiscoveryOptionInput = z.infer<typeof discoveryOptionInputSchema>;

export const discoveryOptionUpdateSchema = z.object({ label: word(80).optional(), hidden: z.boolean().optional() });
export type DiscoveryOptionUpdate = z.infer<typeof discoveryOptionUpdateSchema>;

export interface DiscoveryOptionRow {
  /** Null for a ready-made option nobody changed. */
  id: string | null;
  kind: DiscoveryOptionKind;
  label: string;
  /** The ready-made option's own label, or null for one the person added. */
  builtIn: string | null;
  hidden: boolean;
}

/** Every option of every kind, ready-made ones first; hidden ones only with `hidden: true`. */
export interface DiscoveryOptions {
  options: DiscoveryOptionRow[];
}

// ─── Profiles ───

const list = (max: number, each: number) => z.array(word(each)).max(max).default([]);

export const discoveryProfileInputSchema = z
  .object({
    name: word(80),
    industries: list(20, 80),
    services: list(30, 80),
    countries: z.array(z.string().regex(/^[A-Z]{2}$/, 'Choose a country from the list')).max(60).default([]),
    regions: list(10, 80),
    states: list(20, 80),
    cities: list(30, 80),
    sizes: z.array(z.enum(COMPANY_SIZES)).max(COMPANY_SIZES.length).default([]),
    foundedFrom: z.coerce.number().int().min(1600).max(2100).nullable().optional(),
    foundedTo: z.coerce.number().int().min(1600).max(2100).nullable().optional(),
    audiences: list(20, 80),
    includeKeywords: list(20, 60),
    excludeKeywords: list(30, 60),
    requireWebsite: z.boolean().default(true),
    sources: z.array(z.enum(DISCOVERY_SOURCES)).max(DISCOVERY_SOURCES.length).default([...DISCOVERY_SOURCES]),
    autoRefill: z.boolean().default(true),
  })
  .refine((p) => p.industries.length + p.services.length + p.includeKeywords.length > 0, { message: 'Choose at least one industry, service or keyword', path: ['industries'] })
  .refine((p) => p.foundedFrom == null || p.foundedTo == null || p.foundedFrom <= p.foundedTo, { message: 'The first year must come before the last', path: ['foundedTo'] });
export type DiscoveryProfileInput = z.infer<typeof discoveryProfileInputSchema>;

export interface DiscoveryProfileRow {
  id: string;
  name: string;
  industries: string[];
  services: string[];
  countries: string[];
  regions: string[];
  states: string[];
  cities: string[];
  sizes: CompanySize[];
  foundedFrom: number | null;
  foundedTo: number | null;
  audiences: string[];
  includeKeywords: string[];
  excludeKeywords: string[];
  requireWebsite: boolean;
  sources: DiscoverySource[];
  autoRefill: boolean;
  /** Companies waiting to be looked at. */
  backlog: number;
  converted: number;
  dismissed: number;
  lastSearchAt: string | null;
  /** Every search the filters allow has been run: nothing new will turn up until they change. */
  exhausted: boolean;
  createdAt: string;
  updatedAt: string;
}

// ─── Found companies ───

export const DISCOVERED_STATUSES = ['NEW', 'CONVERTED', 'DISMISSED', 'IN_CRM'] as const;
export type DiscoveredStatus = (typeof DISCOVERED_STATUSES)[number];

export const DISCOVERED_STATUS_LABELS: Record<DiscoveredStatus, string> = {
  NEW: 'New',
  CONVERTED: 'Converted',
  DISMISSED: 'Not relevant',
  IN_CRM: 'Already in CRM',
};

export interface DiscoveredCompanyCard {
  id: string;
  name: string;
  website: string | null;
  domain: string | null;
  /** ISO code, only when the source says so (or the website's country domain does). */
  country: string | null;
  state: string | null;
  city: string | null;
  industry: string | null;
  description: string | null;
  foundedYear: number | null;
  employees: number | null;
  size: CompanySize | null;
  /** The person's words this company matched. */
  matched: string[];
  source: DiscoverySource;
  sourceUrl: string | null;
  status: DiscoveredStatus;
  company: { id: string; name: string } | null;
  foundAt: string;
  decidedAt: string | null;
}

export interface DiscoverySourceUsage {
  source: DiscoverySource;
  used: number;
  limit: number;
  max: number;
  ready: boolean;
  enabled: boolean;
}

export interface DiscoveryUsage {
  /** Today, as YYYY-MM-DD in UTC. */
  day: string;
  /** New companies the caller received today, against their daily number. */
  found: number;
  foundLimit: number;
  sources: DiscoverySourceUsage[];
}

export interface DiscoveryFeed {
  profile: DiscoveryProfileRow;
  /** Up to 20 New companies, best match first. */
  cards: DiscoveredCompanyCard[];
  usage: DiscoveryUsage;
  /**
   * True when this decision emptied the profile's list after at least one company was converted: the profile is done
   * and was removed on its own (its companies stay in Companies and are never suggested again).
   */
  profileRemoved?: boolean;
}

export const discoveryFeedQuerySchema = z.object({
  status: z.enum(DISCOVERED_STATUSES).default('NEW'),
  q: z.string().trim().max(120).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(DISCOVERY_PAGE),
  offset: z.coerce.number().int().min(0).max(100000).default(0),
});
export type DiscoveryFeedQuery = z.infer<typeof discoveryFeedQuerySchema>;

export interface DiscoveryHistoryPage {
  rows: DiscoveredCompanyCard[];
  total: number;
}

export interface DiscoverySearchResult {
  /** Companies added to the backlog by this search. */
  added: number;
  /** Look-ups sent, by source. */
  queries: Partial<Record<DiscoverySource, number>>;
  /** Results dropped because they were already in the CRM or found before. */
  skippedKnown: number;
  /** Results dropped because they did not match the words or filters. */
  skippedNoMatch: number;
  /** Why the search stopped. */
  stop: 'enough' | 'exhausted' | 'daily_companies' | 'daily_sources' | 'time' | 'no_sources' | 'errors';
  /** Sources that failed, with the reason, so people know what to fix. */
  errors: { source: DiscoverySource; message: string }[];
  feed: DiscoveryFeed;
}

export const DISCOVERY_STOP_LABELS: Record<DiscoverySearchResult['stop'], string> = {
  enough: 'Found a full set of new companies.',
  exhausted: 'Every search these filters allow has been run. Widen the filters to find more.',
  daily_companies: 'You reached your daily number of new companies. More come tomorrow, or raise the number in settings.',
  daily_sources: 'The sources reached their daily limits. More come tomorrow, or raise the limits in settings.',
  time: 'Stopped after the time limit; search again to continue.',
  no_sources: 'No source is ready. Turn one on in the profile, or set up web search in settings.',
  errors: 'The sources could not be searched just now. See what each one said below.',
};

export const discoveryDecisionSchema = z.object({ ids: z.array(z.string().uuid()).min(1).max(DISCOVERY_PAGE * 5) });
export type DiscoveryDecisionInput = z.infer<typeof discoveryDecisionSchema>;

export interface DiscoveryConvertResult {
  converted: { id: string; companyId: string; companyName: string }[];
  /** Already in the CRM by the time of converting (someone else added it): removed from the list. */
  alreadyInCrm: { id: string; company: { id: string; name: string } | null }[];
  failed: { id: string; message: string }[];
  feed: DiscoveryFeed;
}

// ─── Settings (whole organisation) ───

export const discoverySettingsInputSchema = z.object({
  /** Address of the organisation's SearXNG server, such as http://searxng:8080. Null clears it. */
  searxngUrl: z.string().trim().url('Enter the full address, starting with http:// or https://').max(300).nullable().optional(),
  /** Google Programmable Search key (kept encrypted); null clears it, absent keeps it. */
  googleApiKey: z.string().trim().min(10, 'Paste the whole key').max(200).nullable().optional(),
  googleCx: z.string().trim().max(120).nullable().optional(),
  /** Look-ups a day for each source, up to its free maximum. */
  limits: z.object(Object.fromEntries(DISCOVERY_SOURCES.map((k) => [k, z.coerce.number().int().min(0).max(5000).optional()])) as Record<DiscoverySource, z.ZodOptional<z.ZodNumber>>).partial().optional(),
  /** New companies each person may receive a day. */
  companiesPerDay: z.coerce.number().int().min(DISCOVERY_DAILY_COMPANIES.min).max(DISCOVERY_DAILY_COMPANIES.max).optional(),
});
export type DiscoverySettingsInput = z.infer<typeof discoverySettingsInputSchema>;

export interface DiscoverySettingsView {
  searxngUrl: string | null;
  googleKeySet: boolean;
  googleKeyHint: string | null;
  googleCx: string | null;
  limits: Record<DiscoverySource, number>;
  companiesPerDay: number;
  /** Whether the caller may change these (the Super Workspace's integration admins). */
  canManage: boolean;
  usage: DiscoveryUsage;
}

/** A test of one source, with what is typed in the settings form (not saved yet); empty values test what is saved. */
export const discoverySourceTestInputSchema = z.object({
  source: z.enum(DISCOVERY_SOURCES),
  searxngUrl: z.string().trim().url('Enter the full address, starting with http:// or https://').max(300).nullable().optional().or(z.literal('')),
  googleApiKey: z.string().trim().max(200).nullable().optional(),
  googleCx: z.string().trim().max(120).nullable().optional(),
});
export type DiscoverySourceTestInput = z.infer<typeof discoverySourceTestInputSchema>;

export interface DiscoverySourceTest {
  source: DiscoverySource;
  ok: boolean;
  message: string;
  /** Results the test search returned. */
  results: number;
}
