import { describe, it, expect, afterEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import i18n from 'i18next'
import PrivacyPolicyPage from '../PrivacyPolicyPage'

describe('PrivacyPolicyPage', () => {
  afterEach(async () => {
    await i18n.changeLanguage('tr')
  })

  it('renders Turkish privacy policy sections, mailto link, GitHub doc link, and back button', () => {
    render(
      <MemoryRouter>
        <PrivacyPolicyPage />
      </MemoryRouter>,
    )

    expect(screen.getByRole('heading', { level: 1, name: 'Gizlilik Politikası' })).toBeInTheDocument()
    expect(screen.getByTestId('privacy-back-btn')).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 2, name: 'Kapsam ve iletişim' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 2, name: 'KVKK kapsamındaki haklar' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'legal@pcislocked.net' })).toHaveAttribute(
      'href',
      'mailto:legal@pcislocked.net',
    )
    expect(screen.getByRole('link', { name: 'GitHub dokümanında' })).toHaveAttribute(
      'href',
      'https://github.com/pcislocked/iett-pwa/blob/master/docs/PRIVACY_POLICY.md',
    )
  })

  it('renders English privacy policy sections and English GitHub doc link when language is en', async () => {
    await i18n.changeLanguage('en')
    render(
      <MemoryRouter>
        <PrivacyPolicyPage />
      </MemoryRouter>,
    )

    expect(screen.getByRole('heading', { level: 1, name: 'Privacy Policy' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 2, name: 'Scope and contact' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 2, name: 'Important note' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'GitHub document' })).toHaveAttribute(
      'href',
      'https://github.com/pcislocked/iett-pwa/blob/master/docs/PRIVACY_POLICY.en.md',
    )
  })
})
