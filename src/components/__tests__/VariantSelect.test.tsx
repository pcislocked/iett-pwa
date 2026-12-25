import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { VariantSelect } from '../VariantSelect'
import { RouteMetadata } from '@/api/client'

const mockMetadata: RouteMetadata[] = [
  {
    hat_kodu: '500T',
    variant_code: '500T_G_G0',
    direction: 0,
    direction_name: 'Gidiş',
    full_name: 'TUZLA - CEVİZLİBAĞ (Gidiş)',
    depar_no: 1,
  },
  {
    hat_kodu: '500T',
    variant_code: '500T_G_G1',
    direction: 0,
    direction_name: 'Gidiş',
    full_name: 'TUZLA - CEVİZLİBAĞ Ekspres (Gidiş)',
    depar_no: 2,
  },
  {
    hat_kodu: '500T',
    variant_code: '500T_D_D0',
    direction: 1,
    direction_name: 'Dönüş',
    full_name: 'CEVİZLİBAĞ - TUZLA (Dönüş)',
    depar_no: 1,
  },
]

describe('VariantSelect Component', () => {
  it('returns null if there are no variants or only 1 variant', () => {
    const { container } = render(
      <VariantSelect
        metadata={null}
        stopsDirections={[]}
        selectedVariant=""
        selectedDirection=""
        onChange={vi.fn()}
      />
    )
    expect(container.firstChild).toBeNull()

    const singleMeta: RouteMetadata[] = [
      {
        hat_kodu: '500T',
        variant_code: '500T_G_G0',
        direction: 0,
        direction_name: 'Gidiş',
        full_name: 'TUZLA - CEVİZLİBAĞ',
        depar_no: 1,
      },
    ]

    const { container: singleContainer } = render(
      <VariantSelect
        metadata={singleMeta}
        stopsDirections={['G']}
        selectedVariant="500T_G_G0"
        selectedDirection="G"
        onChange={vi.fn()}
      />
    )
    expect(singleContainer.firstChild).toBeNull()
  })

  it('renders dropdown and displays selected variant name', () => {
    render(
      <VariantSelect
        metadata={mockMetadata}
        stopsDirections={['G', 'D']}
        selectedVariant="500T_G_G0"
        selectedDirection="G"
        onChange={vi.fn()}
      />
    )

    expect(screen.getByText('TUZLA - CEVİZLİBAĞ (Gidiş)')).toBeInTheDocument()
  })

  it('opens options on click and handles variant selection', () => {
    const handleChange = vi.fn()
    render(
      <VariantSelect
        metadata={mockMetadata}
        stopsDirections={['G', 'D']}
        selectedVariant="500T_G_G0"
        selectedDirection="G"
        onChange={handleChange}
      />
    )

    const button = screen.getByRole('button')
    fireEvent.click(button)

    // Option should be visible
    const returnOption = screen.getByText('CEVİZLİBAĞ - TUZLA (Dönüş)')
    expect(returnOption).toBeInTheDocument()

    fireEvent.click(returnOption)
    expect(handleChange).toHaveBeenCalledWith('500T_D_D0', 'D')
  })

  it('closes dropdown on click outside', () => {
    render(
      <div>
        <div data-testid="outside">Outside</div>
        <VariantSelect
          metadata={mockMetadata}
          stopsDirections={['G', 'D']}
          selectedVariant="500T_G_G0"
          selectedDirection="G"
          onChange={vi.fn()}
        />
      </div>
    )

    const button = screen.getByRole('button')
    fireEvent.click(button)
    expect(screen.getByText('CEVİZLİBAĞ - TUZLA (Dönüş)')).toBeInTheDocument()

    fireEvent.mouseDown(screen.getByTestId('outside'))
    expect(screen.queryByText('CEVİZLİBAĞ - TUZLA (Dönüş)')).not.toBeInTheDocument()
  })

  it('cycles options via ArrowDown/ArrowUp inside listbox and closes on Escape restoring trigger focus', () => {
    render(
      <VariantSelect
        metadata={mockMetadata}
        stopsDirections={['G', 'D']}
        selectedVariant="500T_G_G0"
        selectedDirection="G"
        onChange={vi.fn()}
      />,
    )

    const trigger = screen.getByRole('button')
    fireEvent.click(trigger)

    const listbox = screen.getByRole('listbox')
    expect(listbox.getAttribute('data-dpad-escape-trap')).toBe('true')
    const options = screen.getAllByRole('option')
    expect(options).toHaveLength(3)

    options[0].focus()
    fireEvent.keyDown(listbox, { key: 'ArrowDown' })
    expect(document.activeElement).toBe(options[1])

    fireEvent.keyDown(listbox, { key: 'ArrowDown' })
    expect(document.activeElement).toBe(options[2])

    fireEvent.keyDown(listbox, { key: 'Escape' })
    expect(screen.queryByRole('listbox')).toBeNull()
    expect(document.activeElement).toBe(trigger)
  })

  it('appends active bus counts (N) in trigger and options only when count > 0', () => {
    render(
      <VariantSelect
        metadata={mockMetadata}
        stopsDirections={['G', 'D']}
        selectedVariant="500T_G_G0"
        selectedDirection="G"
        variantBusCounts={{ '500T_G_G0': 3, '500T_G_G1': 0, '500T_D_D0': 5 }}
        onChange={vi.fn()}
      />,
    )

    const trigger = screen.getByRole('button')
    expect(trigger).toHaveTextContent('TUZLA - CEVİZLİBAĞ (Gidiş) (3)')

    fireEvent.click(trigger)
    const options = screen.getAllByRole('option')
    expect(options[0]).toHaveTextContent('TUZLA - CEVİZLİBAĞ (Gidiş) (3)')
    expect(options[1]).toHaveTextContent('TUZLA - CEVİZLİBAĞ Ekspres (Gidiş) (G1)')
    expect(options[1]).not.toHaveTextContent('(0)')
    expect(options[2]).toHaveTextContent('CEVİZLİBAĞ - TUZLA (Dönüş) (5)')
  })
})
