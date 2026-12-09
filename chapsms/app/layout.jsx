import "./globals.css";

import { Suspense } from "react";
import { AuthProvider } from "@/context/AuthContext";
import ThemeProvider from "@/components/ThemeProvider";
import { Toaster } from "react-hot-toast";
import TikTokPixel from "@/components/analytics/TikTokPixel";
import SnapPixel, { SnapPageViews } from "@/components/analytics/SnapPixel";
import AcquisitionCapture from "@/components/analytics/AcquisitionCapture";
import PwaSetup from "@/components/pwa/PwaSetup";

export const metadata = {
  title: "ChapsSmS",
  description: "Virtual numbers for SMS OTP verification",
  applicationName: "ChapsSmS",
  appleWebApp: {
    capable: true,
    title: "ChapsSmS",
    statusBarStyle: "default",
  },
};

export const viewport = {
  themeColor: "#ffffff",
};

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <head>
        <TikTokPixel />
        <SnapPixel />
      </head>
      <body>
        <Suspense fallback={null}>
          <AcquisitionCapture />
          <SnapPageViews />
        </Suspense>
        <PwaSetup />
        <ThemeProvider>
          <AuthProvider>
            {children}
            <Toaster position="top-right" />
          </AuthProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
