import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "DocVault — Chat With Your Documents",
  description: "Private, grounded RAG workspace with citations, versioning, and hard delete.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="antialiased min-h-screen">{children}</body>
    </html>
  );
}
