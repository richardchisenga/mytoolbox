import './globals.css'
import type { Metadata } from 'next'
import { Inter } from 'next/font/google'

const inter = Inter({ subsets: ['latin'], display: 'swap' })

export const metadata: Metadata = {
  title: 'MyToolbox | Your teaching workspace',
  description: 'A practical teaching workspace for Zambian teachers. Prepare lesson plans, schemes of work, weekly forecasts, records and assessments.',
  applicationName: 'MyToolbox',
  themeColor: '#1B5E20',
}

export default function RootLayout({
  children,
}: {
  children: React.ReactNode
}) {
  return (
    <html lang="en">
      <body className={inter.className}>{children}</body>
    </html>
  )
}
