import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Ensembl Cross-species MSA",
  description: "Fetch ortholog protein sequences from Ensembl and run Clustal Omega MSA."
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ko">
      <body>{children}</body>
    </html>
  );
}
