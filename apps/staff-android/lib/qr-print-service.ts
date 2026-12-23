import { Platform } from "react-native";
import * as Print from "expo-print";
import * as Sharing from "expo-sharing";
import {
  buildHotelCheckinPosterHtml,
  buildWallQrSheetHtml,
  type QrStickerRoom,
} from "./qr-pdf";

export async function printWallQrPdf(input: {
  hotelName: string;
  wifiSsid?: string | null;
  rooms: QrStickerRoom[];
  qrDomain?: string;
}): Promise<{ mode: "web_print" | "android_pdf"; uri?: string }> {
  const html = await buildWallQrSheetHtml(input);

  if (Platform.OS === "web") {
    const win = window.open("", "_blank", "width=900,height=1100");
    if (!win) {
      throw new Error("Pop-up blocked. Allow pop-ups to print or save A4 PDF.");
    }
    win.document.open();
    win.document.write(html);
    win.document.close();
    setTimeout(() => {
      win.focus();
      win.print();
    }, 300);
    return { mode: "web_print" };
  }

  const { uri } = await Print.printToFileAsync({ html });
  const canShare = await Sharing.isAvailableAsync();
  if (canShare) {
    await Sharing.shareAsync(uri, {
      mimeType: "application/pdf",
      dialogTitle: `${input.hotelName} — A4 Wall QR Stickers`,
      UTI: "com.adobe.pdf",
    });
  } else {
    await Print.printAsync({ html });
  }
  return { mode: "android_pdf", uri };
}

export async function printHotelCheckinPosterPdf(input: {
  hotelName: string;
  city?: string | null;
  checkinShortCode: string;
  receptionPhone?: string | null;
  qrDomain?: string;
}): Promise<{ mode: "web_print" | "android_pdf"; uri?: string }> {
  const html = await buildHotelCheckinPosterHtml(input);

  if (Platform.OS === "web") {
    const win = window.open("", "_blank", "width=900,height=1100");
    if (!win) {
      throw new Error("Pop-up blocked. Allow pop-ups to print or save A4 PDF.");
    }
    win.document.open();
    win.document.write(html);
    win.document.close();
    setTimeout(() => {
      win.focus();
      win.print();
    }, 300);
    return { mode: "web_print" };
  }

  const { uri } = await Print.printToFileAsync({ html });
  const canShare = await Sharing.isAvailableAsync();
  if (canShare) {
    await Sharing.shareAsync(uri, {
      mimeType: "application/pdf",
      dialogTitle: `${input.hotelName} — Reception Self Check-in QR Poster`,
      UTI: "com.adobe.pdf",
    });
  } else {
    await Print.printAsync({ html });
  }
  return { mode: "android_pdf", uri };
}
