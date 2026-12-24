'use client'

import { useEffect } from 'react'

/**
 * Adds viewport-triggered reveals to elements marked with data-scroll-reveal.
 * Content remains visible when JavaScript or IntersectionObserver is unavailable.
 */
export default function ScrollReveal() {
  useEffect(() => {
    const motionPreference = window.matchMedia('(prefers-reduced-motion: reduce)')
    if (motionPreference.matches || !('IntersectionObserver' in window)) return

    const targets = Array.from(
      document.querySelectorAll<HTMLElement>('[data-scroll-reveal]')
    )

    if (targets.length === 0) return

    const root = document.documentElement
    root.classList.add('mt-scroll-motion-ready')

    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (!entry.isIntersecting) return
          entry.target.classList.add('is-visible')
          observer.unobserve(entry.target)
        })
      },
      {
        root: null,
        rootMargin: '0px 0px -8% 0px',
        threshold: 0.08,
      }
    )

    targets.forEach((target) => observer.observe(target))

    const handleMotionPreferenceChange = (event: MediaQueryListEvent) => {
      if (!event.matches) return
      observer.disconnect()
      root.classList.remove('mt-scroll-motion-ready')
      targets.forEach((target) => target.classList.add('is-visible'))
    }

    motionPreference.addEventListener('change', handleMotionPreferenceChange)

    return () => {
      observer.disconnect()
      motionPreference.removeEventListener('change', handleMotionPreferenceChange)
      root.classList.remove('mt-scroll-motion-ready')
    }
  }, [])

  return null
}
