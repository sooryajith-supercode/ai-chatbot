import './globals.css';
import type { Metadata } from 'next';
import Script from 'next/script';

export const metadata: Metadata = {
  title: 'AI Chatbot Dashboard',
  description: 'Manage your website AI assistant',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        {children}
        {/* Markboard: on-page review comments. Loads after the page is interactive. */}
        <Script
          src="https://markboard-eight.vercel.app/widget.js"
          data-key="proj_S43-UoXH5BzGi08z1OCIzEs5"
          strategy="afterInteractive"
        />
      </body>
    </html>
  );
}
