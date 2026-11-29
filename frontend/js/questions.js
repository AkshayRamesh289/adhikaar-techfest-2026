// Adaptive questionnaire definition. Pure data + pure functions (Node-importable).

export const STATES = [
  { code: "AN", name: "Andaman and Nicobar Islands", name_hi: "अंडमान और निकोबार द्वीप समूह" },
  { code: "AP", name: "Andhra Pradesh", name_hi: "आंध्र प्रदेश" },
  { code: "AR", name: "Arunachal Pradesh", name_hi: "अरुणाचल प्रदेश" },
  { code: "AS", name: "Assam", name_hi: "असम" },
  { code: "BR", name: "Bihar", name_hi: "बिहार" },
  { code: "CH", name: "Chandigarh", name_hi: "चंडीगढ़" },
  { code: "CG", name: "Chhattisgarh", name_hi: "छत्तीसगढ़" },
  { code: "DN", name: "Dadra and Nagar Haveli and Daman and Diu", name_hi: "दादरा और नगर हवेली और दमन और दीव" },
  { code: "DL", name: "Delhi", name_hi: "दिल्ली" },
  { code: "GA", name: "Goa", name_hi: "गोवा" },
  { code: "GJ", name: "Gujarat", name_hi: "गुजरात" },
  { code: "HR", name: "Haryana", name_hi: "हरियाणा" },
  { code: "HP", name: "Himachal Pradesh", name_hi: "हिमाचल प्रदेश" },
  { code: "JK", name: "Jammu and Kashmir", name_hi: "जम्मू और कश्मीर" },
  { code: "JH", name: "Jharkhand", name_hi: "झारखंड" },
  { code: "KA", name: "Karnataka", name_hi: "कर्नाटक" },
  { code: "KL", name: "Kerala", name_hi: "केरल" },
  { code: "LA", name: "Ladakh", name_hi: "लद्दाख" },
  { code: "LD", name: "Lakshadweep", name_hi: "लक्षद्वीप" },
  { code: "MP", name: "Madhya Pradesh", name_hi: "मध्य प्रदेश" },
  { code: "MH", name: "Maharashtra", name_hi: "महाराष्ट्र" },
  { code: "MN", name: "Manipur", name_hi: "मणिपुर" },
  { code: "ML", name: "Meghalaya", name_hi: "मेघालय" },
  { code: "MZ", name: "Mizoram", name_hi: "मिज़ोरम" },
  { code: "NL", name: "Nagaland", name_hi: "नागालैंड" },
  { code: "OD", name: "Odisha", name_hi: "ओडिशा" },
  { code: "PY", name: "Puducherry", name_hi: "पुडुचेरी" },
  { code: "PB", name: "Punjab", name_hi: "पंजाब" },
  { code: "RJ", name: "Rajasthan", name_hi: "राजस्थान" },
  { code: "SK", name: "Sikkim", name_hi: "सिक्किम" },
  { code: "TN", name: "Tamil Nadu", name_hi: "तमिलनाडु" },
  { code: "TS", name: "Telangana", name_hi: "तेलंगाना" },
  { code: "TR", name: "Tripura", name_hi: "त्रिपुरा" },
  { code: "UP", name: "Uttar Pradesh", name_hi: "उत्तर प्रदेश" },
  { code: "UK", name: "Uttarakhand", name_hi: "उत्तराखंड" },
  { code: "WB", name: "West Bengal", name_hi: "पश्चिम बंगाल" },
];

export function stateName(code, lang = "en") {
  const s = STATES.find((x) => x.code === code);
  if (!s) return code || "";
  return lang === "hi" ? s.name_hi : s.name;
}

const yesNo = [
  { value: true, label: "Yes", label_hi: "हाँ" },
  { value: false, label: "No", label_hi: "नहीं" },
];

export const QUESTIONS = [
  {
    id: "age", type: "number", min: 0, max: 120, step: 1, required: true,
    label: "How old are you?", label_hi: "आपकी उम्र कितनी है?",
    help: "Age in completed years. Many schemes have age limits.",
    help_hi: "पूरे किए गए वर्षों में उम्र। कई योजनाओं में आयु सीमा होती है।",
    placeholder: "e.g. 19", showIf: null,
  },
  {
    id: "gender", type: "choice", required: true,
    label: "What is your gender?", label_hi: "आपका लिंग क्या है?",
    help: "Some schemes are only for women or girls.",
    help_hi: "कुछ योजनाएँ केवल महिलाओं या बालिकाओं के लिए हैं।",
    options: [
      { value: "female", label: "Female", label_hi: "महिला" },
      { value: "male", label: "Male", label_hi: "पुरुष" },
      { value: "transgender", label: "Others", label_hi: "अन्य" },
    ],
    showIf: null,
  },
  {
    id: "state", type: "select", required: true,
    label: "Which state or UT do you live in?", label_hi: "आप किस राज्य या केंद्र शासित प्रदेश में रहते हैं?",
    help: "Your domicile state decides state-government schemes.",
    help_hi: "आपका मूल निवास राज्य, राज्य सरकार की योजनाएँ तय करता है।",
    options: STATES.map((s) => ({ value: s.code, label: s.name, label_hi: s.name_hi })),
    showIf: null,
  },
  {
    id: "area", type: "choice",
    label: "Do you live in a village or a town/city?", label_hi: "आप गाँव में रहते हैं या शहर/कस्बे में?",
    help: "Housing and employment schemes differ for rural and urban areas.",
    help_hi: "आवास और रोज़गार योजनाएँ ग्रामीण और शहरी क्षेत्रों के लिए अलग होती हैं।",
    options: [
      { value: "rural", label: "Village (rural)", label_hi: "गाँव (ग्रामीण)" },
      { value: "urban", label: "Town / city (urban)", label_hi: "कस्बा / शहर (शहरी)" },
    ],
    showIf: null,
  },
  {
    id: "category", type: "choice",
    label: "Which social category do you belong to?", label_hi: "आप किस सामाजिक वर्ग से हैं?",
    help: "As written on your caste/EWS certificate. Choose General if you have none.",
    help_hi: "जैसा आपके जाति/EWS प्रमाण पत्र पर लिखा है। कोई न हो तो सामान्य चुनें।",
    options: [
      { value: "General", label: "General", label_hi: "सामान्य" },
      { value: "EWS", label: "EWS (Economically Weaker Section)", label_hi: "EWS (आर्थिक रूप से कमज़ोर वर्ग)" },
      { value: "OBC", label: "OBC", label_hi: "अन्य पिछड़ा वर्ग (OBC)" },
      { value: "SC", label: "SC (Scheduled Caste)", label_hi: "अनुसूचित जाति (SC)" },
      { value: "ST", label: "ST (Scheduled Tribe)", label_hi: "अनुसूचित जनजाति (ST)" },
    ],
    showIf: null,
  },
  {
    id: "annual_income", type: "number", min: 0, max: 100000000, step: 1000,
    label: "What is your family's total annual income (₹)?", label_hi: "आपके परिवार की कुल वार्षिक आय (₹) कितनी है?",
    help: "Income of all earning members in a year, as on your income certificate.",
    help_hi: "एक वर्ष में सभी कमाने वाले सदस्यों की आय, जैसा आय प्रमाण पत्र में है।",
    placeholder: "e.g. 180000", showIf: null,
  },
  {
    id: "occupation", type: "choice",
    label: "What do you mainly do?", label_hi: "आप मुख्य रूप से क्या करते हैं?",
    help: "Pick the closest match.", help_hi: "सबसे नज़दीकी विकल्प चुनें।",
    options: [
      { value: "student", label: "Student", label_hi: "विद्यार्थी" },
      { value: "farmer", label: "Farmer", label_hi: "किसान" },
      { value: "labourer", label: "Labourer / daily wage", label_hi: "मज़दूर / दिहाड़ी" },
      { value: "unemployed", label: "Looking for work", label_hi: "बेरोज़गार" },
      { value: "salaried", label: "Salaried job", label_hi: "वेतनभोगी नौकरी" },
      { value: "self_employed", label: "Own business / self-employed", label_hi: "स्वरोज़गार / अपना व्यवसाय" },
      { value: "homemaker", label: "Homemaker", label_hi: "गृहिणी" },
      { value: "other", label: "Other", label_hi: "अन्य" },
    ],
    showIf: null,
  },
  {
    id: "is_student", type: "boolean",
    label: "Are you currently studying?", label_hi: "क्या आप अभी पढ़ाई कर रहे हैं?",
    help: "In school, college, ITI or any course.", help_hi: "स्कूल, कॉलेज, ITI या किसी कोर्स में।",
    options: yesNo,
    showIf: null,
  },
  {
    id: "education_level", type: "choice",
    label: "What are you studying now (or the highest level you completed)?",
    label_hi: "आप अभी क्या पढ़ रहे हैं (या आपकी सर्वोच्च पूरी की गई शिक्षा)?",
    help: "Students: current class/course. Others: highest completed.",
    help_hi: "विद्यार्थी: वर्तमान कक्षा/कोर्स। अन्य: सर्वोच्च पूरी की गई शिक्षा।",
    options: [
      { value: "none", label: "No formal schooling", label_hi: "औपचारिक शिक्षा नहीं" },
      { value: "class_1_8", label: "Class 1–8", label_hi: "कक्षा 1–8" },
      { value: "class_9_10", label: "Class 9–10", label_hi: "कक्षा 9–10" },
      { value: "class_11_12", label: "Class 11–12", label_hi: "कक्षा 11–12" },
      { value: "diploma", label: "Diploma / ITI / Polytechnic", label_hi: "डिप्लोमा / ITI / पॉलिटेक्निक" },
      { value: "ug", label: "Graduation (UG)", label_hi: "स्नातक (UG)" },
      { value: "pg", label: "Post-graduation (PG)", label_hi: "स्नातकोत्तर (PG)" },
      { value: "phd", label: "PhD", label_hi: "पीएचडी" },
    ],
    showIf: null,
  },
  {
    id: "last_exam_percent", type: "number", min: 0, max: 100, step: 0.1,
    label: "What percentage did you score in your last exam?", label_hi: "पिछली परीक्षा में आपके कितने प्रतिशत अंक आए?",
    help: "Marks % of your last qualifying exam (convert CGPA × 9.5 if needed).",
    help_hi: "पिछली योग्यता परीक्षा के अंक % (CGPA हो तो × 9.5 करें)।",
    placeholder: "e.g. 72.5",
    // No marks to ask about when the person has no formal education.
    showIf: (p) => isStudent(p) && p.education_level !== "none",
  },
  {
    id: "land_acres", type: "number", min: 0, max: 10000, step: 0.1,
    label: "How much agricultural land does your family own (acres)?",
    label_hi: "आपके परिवार के पास कितनी कृषि भूमि है (एकड़)?",
    help: "1 hectare ≈ 2.47 acres. Enter 0 if none.", help_hi: "1 हेक्टेयर ≈ 2.47 एकड़। न हो तो 0 लिखें।",
    placeholder: "e.g. 2", showIf: (p) => p.occupation === "farmer",
  },
  {
    id: "bpl", type: "boolean",
    label: "Does your family have a BPL or ration card (AAY/PHH)?",
    label_hi: "क्या आपके परिवार के पास BPL या राशन कार्ड (AAY/PHH) है?",
    help: "Below Poverty Line / priority household ration card.",
    help_hi: "गरीबी रेखा से नीचे / प्राथमिकता वाले परिवार का राशन कार्ड।",
    options: yesNo, showIf: null,
  },
  {
    id: "minority", type: "boolean",
    label: "Do you belong to a minority community?", label_hi: "क्या आप अल्पसंख्यक समुदाय से हैं?",
    help: "Muslim, Christian, Sikh, Buddhist, Jain or Parsi.",
    help_hi: "मुस्लिम, ईसाई, सिख, बौद्ध, जैन या पारसी।",
    options: yesNo, showIf: null,
  },
  {
    id: "disability", type: "boolean",
    label: "Do you have a disability?", label_hi: "क्या आप दिव्यांग हैं?",
    help: "Any benchmark disability certified by a medical authority.",
    help_hi: "चिकित्सा प्राधिकारी द्वारा प्रमाणित कोई भी दिव्यांगता।",
    options: yesNo, showIf: null,
  },
  {
    id: "disability_percent", type: "number", min: 0, max: 100, step: 1,
    label: "What is your disability percentage?", label_hi: "आपकी दिव्यांगता का प्रतिशत कितना है?",
    help: "As written on your disability certificate / UDID card.",
    help_hi: "जैसा आपके दिव्यांगता प्रमाण पत्र / UDID कार्ड पर लिखा है।",
    placeholder: "e.g. 40", showIf: (p) => p.disability === true,
  },
  {
    id: "marital_status", type: "choice",
    label: "What is your marital status?", label_hi: "आपकी वैवाहिक स्थिति क्या है?",
    help: "Needed for widow pension and marriage-assistance schemes.",
    help_hi: "विधवा पेंशन और विवाह सहायता योजनाओं के लिए आवश्यक।",
    options: [
      { value: "single", label: "Unmarried", label_hi: "अविवाहित" },
      { value: "married", label: "Married", label_hi: "विवाहित" },
      { value: "widowed", label: "Widowed", label_hi: "विधवा / विधुर" },
      { value: "divorced", label: "Divorced / separated", label_hi: "तलाकशुदा / अलग" },
    ],
    showIf: (p) => p.age == null || p.age === "" || Number(p.age) >= 18,
  },
  {
    id: "name", type: "text", required: false, maxLength: 80,
    label: "Your full name as on your documents (optional)",
    label_hi: "दस्तावेज़ों पर लिखा आपका पूरा नाम (वैकल्पिक)",
    help: "Only used to match names on documents you upload. Stays on your device.",
    help_hi: "केवल अपलोड किए गए दस्तावेज़ों पर नाम मिलाने के लिए। आपके डिवाइस पर ही रहता है।",
    placeholder: "e.g. Ravi Kumar", showIf: null,
  },
];

function isStudent(p) {
  return p.is_student === true || p.occupation === "student";
}

/** QUESTIONS whose showIf(profile) is true (or which have no showIf). */
export function visibleQuestions(profile = {}) {
  const p = profile || {};
  return QUESTIONS.filter((q) => {
    if (typeof q.showIf !== "function") return true;
    try { return !!q.showIf(p); } catch { return true; }
  });
}

/**
 * Normalise a profile: if occupation is student, is_student = true; drop answers to
 * questions that are now hidden (e.g. land_acres after occupation changed). Pure.
 */
export function normalizeProfile(profile = {}) {
  const p = { ...(profile || {}) };
  if (p.occupation === "student" && p.is_student == null) p.is_student = true;
  const visible = new Set(visibleQuestions(p).map((q) => q.id));
  for (const q of QUESTIONS) {
    if (!visible.has(q.id) && q.id !== "is_student") delete p[q.id];
  }
  if (p.disability === false) delete p.disability_percent;
  return p;
}
