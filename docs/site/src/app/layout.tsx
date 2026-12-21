import type { Metadata } from 'next'
import type { ReactNode } from 'react'
import { RootProvider } from 'fumadocs-ui/provider/next'
import './globals.css'

const siteUrl = 'https://whale.dev'

export const metadata: Metadata = {
  title: 'Whale Docs — Agent Development Environment Documentation',
  description:
    'Product documentation for Whale — the open-source Agent Development Environment (ADE) for running Claude Code, Codex, Gemini CLI, Cursor CLI, and other AI coding agents across isolated git worktrees.',
  metadataBase: new URL(siteUrl),
  applicationName: 'Whale',
  authors: [{ name: 'Lovecast Inc. d/b/a Stably AI', url: 'https://stably.ai' }],
  creator: 'Lovecast Inc. d/b/a Stably AI',
  publisher: 'Lovecast Inc. d/b/a Stably AI',
  category: 'Developer Tools',
  icons: {
    icon: '/docs/favicon.ico',
    shortcut: '/docs/favicon.ico'
  },
  openGraph: {
    type: 'website',
    locale: 'en_US',
    url: `${siteUrl}/docs`,
    siteName: 'Whale',
    title: 'Whale Docs',
    description:
      'Product documentation for Whale — the open-source Agent Development Environment (ADE) for AI coding agents.',
    images: [
      {
        url: '/docs/og',
        width: 1200,
        height: 630,
        alt: 'Whale Docs'
      }
    ]
  },
  twitter: {
    card: 'summary_large_image',
    site: '@whale_build',
    creator: '@whale_build',
    title: 'Whale Docs',
    description:
      'Product documentation for Whale — the open-source Agent Development Environment (ADE) for AI coding agents.',
    images: ['/docs/og']
  },
  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
      'max-image-preview': 'large',
      'max-snippet': -1,
      'max-video-preview': -1
    }
  },
  alternates: {
    canonical: `${siteUrl}/docs`
  }
}

export default function RootLayout({
  children
}: Readonly<{
  children: ReactNode
}>) {
  return (
    <html lang="en" className="dark bg-background text-foreground" suppressHydrationWarning>
      <body className="font-sans antialiased" suppressHydrationWarning>
        <RootProvider theme={{ enabled: false, forcedTheme: 'dark' }} search={{ enabled: false }}>
          {children}
        </RootProvider>
      </body>
    </html>
  )
}
