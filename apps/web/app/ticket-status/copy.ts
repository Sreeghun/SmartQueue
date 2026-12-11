import type { KioskLanguage } from "../kiosk/copy";

export type TicketStatus = "waiting" | "called" | "held" | "serving" | "completed" | "skipped" | "cancelled";
type Copy = {
  heading: string;
  language: string;
  yours: string;
  ticket: string;
  date: string;
  retry: string;
  messages: Record<"loading" | "closed" | "offline" | "unverified", string>;
  states: Record<TicketStatus, readonly [string,string]>;
};

export const ticketText: Record<KioskLanguage,Copy> = {
  en: {
    heading: "Ticket status", language: "Language", yours: "Your walk-in ticket", ticket: "Walk-in ticket", date: "Business date", retry: "Check again",
    messages: {
      loading: "Checking your ticket.",
      closed: "This ticket link is unavailable. Ask reception for help.",
      offline: "Connection interrupted. Checking again shortly.",
      unverified: "We couldn’t verify your ticket details. We’ll check again shortly.",
    },
    states: {
      waiting: ["Waiting", "Keep your ticket. Watch for your number to be called."],
      called: ["Called", "Follow the waiting-room display or reception’s directions."],
      held: ["On hold", "Please wait until reception calls your ticket again."],
      serving: ["In service", "Your ticket is being served."],
      completed: ["Completed", "Your visit has been marked complete."],
      skipped: ["Missed call", "Ask reception if you can rejoin the queue."],
      cancelled: ["Cancelled", "This ticket is no longer in the queue."],
    },
  },
  te: {
    heading: "టికెట్ స్థితి", language: "భాష", yours: "మీ వాక్-ఇన్ టికెట్", ticket: "వాక్-ఇన్ టికెట్", date: "వ్యాపార తేదీ", retry: "మళ్లీ తనిఖీ చేయండి",
    messages: {
      loading: "మీ టికెట్‌ను తనిఖీ చేస్తున్నాం.",
      closed: "ఈ టికెట్ లింక్ అందుబాటులో లేదు. సహాయం కోసం రిసెప్షన్‌ను అడగండి.",
      offline: "కనెక్షన్ తెగిపోయింది. త్వరలో మళ్లీ తనిఖీ చేస్తాం.",
      unverified: "మీ టికెట్ వివరాలను నిర్ధారించలేకపోయాం. త్వరలో మళ్లీ తనిఖీ చేస్తాం.",
    },
    states: {
      waiting: ["వేచి ఉంది", "మీ టికెట్‌ను ఉంచుకోండి. మీ నంబర్ పిలిచే వరకు వేచి ఉండండి."],
      called: ["పిలిచారు", "వేచి ఉండే గదిలోని డిస్‌ప్లేను చూడండి లేదా రిసెప్షన్ సూచనలు పాటించండి."],
      held: ["తాత్కాలికంగా నిలిపారు", "రిసెప్షన్ మళ్లీ పిలిచే వరకు దయచేసి వేచి ఉండండి."],
      serving: ["సేవ అందుతోంది", "మీ టికెట్‌కు ప్రస్తుతం సేవ అందుతోంది."],
      completed: ["పూర్తయింది", "మీ సందర్శన పూర్తయినట్లు నమోదు చేశారు."],
      skipped: ["పిలుపు మిస్సైంది", "మళ్లీ క్యూలో చేరవచ్చా అని రిసెప్షన్‌ను అడగండి."],
      cancelled: ["రద్దయింది", "ఈ టికెట్ ఇప్పుడు క్యూలో లేదు."],
    },
  },
  hi: {
    heading: "टिकट की स्थिति", language: "भाषा", yours: "आपका वॉक-इन टिकट", ticket: "वॉक-इन टिकट", date: "व्यवसाय की तारीख", retry: "फिर से जाँचें",
    messages: {
      loading: "आपका टिकट जाँचा जा रहा है।",
      closed: "यह टिकट लिंक उपलब्ध नहीं है। मदद के लिए रिसेप्शन से पूछें।",
      offline: "कनेक्शन टूट गया। थोड़ी देर में फिर जाँचेंगे।",
      unverified: "आपके टिकट के विवरण की पुष्टि नहीं हो सकी। थोड़ी देर में फिर जाँचेंगे।",
    },
    states: {
      waiting: ["प्रतीक्षा में", "अपना टिकट रखें। अपना नंबर पुकारे जाने तक प्रतीक्षा करें।"],
      called: ["नंबर पुकारा गया", "प्रतीक्षा कक्ष की स्क्रीन देखें या रिसेप्शन के निर्देशों का पालन करें।"],
      held: ["अभी रुका है", "रिसेप्शन से दोबारा बुलाए जाने तक कृपया प्रतीक्षा करें।"],
      serving: ["सेवा जारी है", "आपके टिकट पर सेवा दी जा रही है।"],
      completed: ["पूरा हुआ", "आपकी मुलाक़ात पूरी दर्ज की गई है।"],
      skipped: ["पुकार छूट गई", "रिसेप्शन से पूछें कि क्या आप फिर से कतार में शामिल हो सकते हैं।"],
      cancelled: ["रद्द", "यह टिकट अब कतार में नहीं है।"],
    },
  },
};
