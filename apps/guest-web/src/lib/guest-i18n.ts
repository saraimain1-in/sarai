/**
 * Standalone ultra-light bilingual dictionary (EN / हिन्दी) for apps/guest-web.
 * ZERO @sarai/shared or @supabase/* imports so mobile 4G bundles stay tiny.
 */

export type GuestLang = "en" | "hi";

export const GUEST_LANG_STORAGE_KEY = "sarai:guest:lang";

export function parseGuestLang(raw: string | null | undefined): GuestLang {
  return raw === "hi" ? "hi" : "en";
}

export function readGuestLang(
  storage?: Pick<Storage, "getItem">,
): GuestLang {
  try {
    const store = storage ?? (typeof window !== "undefined" ? window.localStorage : null);
    if (!store) return "en";
    return parseGuestLang(store.getItem(GUEST_LANG_STORAGE_KEY));
  } catch {
    return "en";
  }
}

export function writeGuestLang(
  lang: GuestLang,
  storage?: Pick<Storage, "setItem">,
): void {
  try {
    const store = storage ?? (typeof window !== "undefined" ? window.localStorage : null);
    if (!store) return;
    store.setItem(GUEST_LANG_STORAGE_KEY, lang);
  } catch {
    // Ignore private mode / quota errors.
  }
}

export const GUEST_I18N = {
  en: {
    "lang.toggle": "हिं",
    "lang.a11y": "Switch to Hindi",

    // Room QR Shell
    "room.headerEyebrow": "ROOM {{room}} · IN-ROOM DESK",
    "room.wifiBtn": "UNLOCK WI-FI",
    "room.wifiCopy": "COPY PASSWORD",
    "room.wifiCopied": "COPIED",
    "room.callWaiter": "CALL WAITER",
    "room.nightBannerTitle": "Morning Pre-Order Mode",
    "room.nightBannerSub": "Kitchen is closed for live orders. Schedule breakfast for tomorrow morning.",
    "room.callReception": "CALL RECEPTION",
    "room.staleTitle": "Your Stay Session Has Ended",
    "room.staleBody": "This room QR was reset after checkout or room change. Please scan again or contact Reception.",
    "room.sendWaiterBtn": "SEND REQUEST →",
    "room.cancel": "CANCEL",
    "room.waiterTitle": "Call Waiter / Room Service",
    "room.waiterPlaceholder": "Add a quick note (optional)",

    // Self Check-in QR
    "sc.eyebrowSelect": "STEP 1 OF 2 · SELECT YOUR ROOM",
    "sc.eyebrowBooking": "CONFIRMED BOOKING FOUND",
    "sc.eyebrowModeBooking": "VIA BOOKING · ALL FIELDS REQUIRED",
    "sc.eyebrowModeWalkin": "WALK-IN REGISTER · ALL FIELDS REQUIRED",
    "sc.title": "Guest Self Check-in",
    "sc.registerTitle": "Register · Room {{room}}",
    "sc.pickRoomSub": "Choose the room shown to you by Front Desk.",
    "sc.noRoomsTitle": "No Rooms Available Right Now",
    "sc.noRoomsBody": "Please speak with Reception to assign your room.",
    "sc.bookedBadge": "BOOKED",
    "sc.changeRoom": "← CHANGE ROOM",
    "sc.forkSub": "This room has a confirmed reservation on file. How are you checking in?",
    "sc.viaBookingTag": "VIA BOOKING",
    "sc.viaBookingTitle": "I have a Booking",
    "sc.viaBookingHint": "Checking in for a spouse/family member? You can update name & phone on the next step.",
    "sc.walkinTag": "WALK-IN GUEST",
    "sc.walkinTitle": "New Walk-in Check-in",
    "sc.walkinHint": "Choose this if the previous booking was cancelled or does not belong to you.",
    "sc.fullName": "FULL GUEST NAME *",
    "sc.fatherName": "FATHER'S / GUARDIAN'S NAME *",
    "sc.phone": "10-DIGIT WHATSAPP NUMBER *",
    "sc.nationality": "NATIONALITY *",
    "sc.address": "FULL HOME ADDRESS *",
    "sc.checkinDt": "CHECK-IN DATE & TIME *",
    "sc.checkoutDt": "CHECK-OUT DATE & TIME *",
    "sc.comingFrom": "COMING FROM *",
    "sc.goingTo": "GOING TO *",
    "sc.vehicle": "VEHICLE NUMBER *",
    "sc.vehicleExempt": "VEHICLE NUMBER (EXEMPT)",
    "sc.noVehicle": "No Vehicle / Taxi / Bus",
    "sc.idType": "GOVERNMENT ID TYPE *",
    "sc.idFront": "ID FRONT PHOTO *",
    "sc.idBackReq": "ID BACK PHOTO *",
    "sc.idBackOpt": "ID BACK (OPTIONAL)",
    "sc.tapCamera": "TAP / CAMERA",
    "sc.uploading": "UPLOADING...",
    "sc.uploaded": "✓ UPLOADED",
    "sc.choosePhoto": "CHOOSE PHOTO",
    "sc.signatureLabel": "GUEST SIGNATURE *",
    "sc.signatureClear": "CLEAR",
    "sc.signatureHint": "Sign inside the box with your finger or mouse.",
    "sc.submitBtn": "ASK TO APPROVE →",
    "sc.submittingBtn": "SENDING TO RECEPTION...",
    "sc.waitingEyebrow": "AWAITING RECEPTION APPROVAL",
    "sc.waitingTitle": "Room {{room}} Check-in Sent",
    "sc.waitingPoll": "● CHECKING STATUS EVERY 4 SECONDS...",
    "sc.rejectedEyebrow": "REQUEST NOT APPROVED",
    "sc.rejectedTitle": "Please Update & Resubmit",
    "sc.resubmitBtn": "EDIT DETAILS & RESUBMIT →",
  },
  hi: {
    "lang.toggle": "EN",
    "lang.a11y": "Switch to English",

    // Room QR Shell
    "room.headerEyebrow": "कमरा {{room}} · रूम सर्विस",
    "room.wifiBtn": "WI-FI खोलें",
    "room.wifiCopy": "पासवर्ड कॉपी करें",
    "room.wifiCopied": "कॉपी हो गया",
    "room.callWaiter": "वेटर बुलाएं",
    "room.nightBannerTitle": "सुबह का प्री-ऑर्डर मोड",
    "room.nightBannerSub": "अभी लाइव किचन बंद है। कल सुबह के नाश्ते का ऑर्डर पहले से चुनें।",
    "room.callReception": "रिसेप्शन कॉल करें",
    "room.staleTitle": "आपका स्टे सत्र समाप्त हो गया",
    "room.staleBody": "चेक-आउट या कमरा बदलने के बाद यह QR रीसेट हो गया है। कृपया रिसेप्शन से संपर्क करें।",
    "room.sendWaiterBtn": "अनुरोध भेजें →",
    "room.cancel": "रद्द करें",
    "room.waiterTitle": "वेटर / रूम सर्विस बुलाएं",
    "room.waiterPlaceholder": "छोटा नोट लिखें (वैकल्पिक)",

    // Self Check-in QR
    "sc.eyebrowSelect": "चरण 1 / 2 · अपना कमरा चुनें",
    "sc.eyebrowBooking": "कन्फ़र्म बुकिंग मिली",
    "sc.eyebrowModeBooking": "बुकिंग द्वारा · सभी विवरण आवश्यक",
    "sc.eyebrowModeWalkin": "वॉक-इन रजिस्टर · सभी विवरण आवश्यक",
    "sc.title": "गेस्ट सेल्फ चेक-इन",
    "sc.registerTitle": "रजिस्टर · कमरा {{room}}",
    "sc.pickRoomSub": "फ्रंट डेस्क द्वारा दिखाया गया कमरा चुनें।",
    "sc.noRoomsTitle": "अभी कोई कमरा उपलब्ध नहीं",
    "sc.noRoomsBody": "कृपया कमरा आवंटन के लिए रिसेप्शन से मिलें।",
    "sc.bookedBadge": "बुक",
    "sc.changeRoom": "← कमरा बदलें",
    "sc.forkSub": "इस कमरे में एक कन्फ़र्म बुकिंग है। आप कैसे चेक-इन कर रहे हैं?",
    "sc.viaBookingTag": "बुकिंग द्वारा",
    "sc.viaBookingTitle": "मेरी बुकिंग है",
    "sc.viaBookingHint": "परिवार के किसी सदस्य के लिए चेक-इन? अगले चरण में नाम और नंबर बदल सकते हैं।",
    "sc.walkinTag": "वॉक-इन गेस्ट",
    "sc.walkinTitle": "नया वॉक-इन चेक-इन",
    "sc.walkinHint": "यदि पुरानी बुकिंग रद्द हो चुकी है या आपकी नहीं है, तो यह चुनें।",
    "sc.fullName": "अतिथि का पूरा नाम *",
    "sc.fatherName": "पिता / अभिभावक का नाम *",
    "sc.phone": "10-अंकीय WhatsApp नंबर *",
    "sc.nationality": "राष्ट्रीयता *",
    "sc.address": "घर का पूरा पता *",
    "sc.checkinDt": "चेक-इन तारीख और समय *",
    "sc.checkoutDt": "चेक-आउट तारीख और समय *",
    "sc.comingFrom": "कहाँ से आए *",
    "sc.goingTo": "कहाँ जा रहे हैं *",
    "sc.vehicle": "गाड़ी नंबर *",
    "sc.vehicleExempt": "गाड़ी नंबर (छूट)",
    "sc.noVehicle": "कोई गाड़ी नहीं / टैक्सी / बस",
    "sc.idType": "सरकारी आईडी प्रकार *",
    "sc.idFront": "आईडी आगे की फोटो *",
    "sc.idBackReq": "आईडी पीछे की फोटो *",
    "sc.idBackOpt": "आईडी पीछे (वैकल्पिक)",
    "sc.tapCamera": "टैप / कैमरा",
    "sc.uploading": "अपलोड हो रहा है...",
    "sc.uploaded": "✓ अपलोड हुआ",
    "sc.choosePhoto": "फोटो चुनें",
    "sc.signatureLabel": "अतिथि के हस्ताक्षर *",
    "sc.signatureClear": "साफ़ करें",
    "sc.signatureHint": "बॉक्स के अंदर उंगली या माउस से हस्ताक्षर करें।",
    "sc.submitBtn": "स्वीकृति के लिए भेजें →",
    "sc.submittingBtn": "रिसेप्शन को भेजा जा रहा है...",
    "sc.waitingEyebrow": "रिसेप्शन की स्वीकृति प्रतीक्षित",
    "sc.waitingTitle": "कमरा {{room}} चेक-इन भेजा गया",
    "sc.waitingPoll": "● हर 4 सेकंड में स्थिति जांची जा रही है...",
    "sc.rejectedEyebrow": "अनुरोध स्वीकृत नहीं हुआ",
    "sc.rejectedTitle": "कृपया विवरण सुधारें और पुनः भेजें",
    "sc.resubmitBtn": "विवरण सुधारें और भेजें →",
  },
} as const;

export type GuestI18nKey = keyof typeof GUEST_I18N.en;

export function tGuest(
  lang: GuestLang,
  key: GuestI18nKey,
  vars?: Record<string, string | number>,
): string {
  const dict = GUEST_I18N[lang] ?? GUEST_I18N.en;
  let template: string = dict[key] ?? GUEST_I18N.en[key] ?? key;
  if (vars) {
    for (const [k, v] of Object.entries(vars)) {
      template = template.replaceAll(`{{${k}}}`, String(v));
    }
  }
  return template;
}
