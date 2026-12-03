import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { StartupSplashOverlay } from '../src/components/StartupSplashOverlay';

describe('Konya Büyükşehir Belediyesi Kırmızı MAN 7.8s Kısa & Net Açılış Sahnesi', () => {
  it('sıfır yazı, sıfır buton ve sıfır blur filtresi ile kayar far -> ön aydınlanma -> siyah dip kesimi -> yan hareket akışını işler', () => {
    const onFinish = vi.fn();
    const { container, rerender } = render(
      <StartupSplashOverlay open={true} onFinish={onFinish} freezeAtMs={1150} />
    );

    const root = screen.getByTestId('konya-startup-splash');
    expect(root).toHaveAttribute('data-scene', 'front-kayar-far');
    expect(container.textContent?.trim()).toBe('');
    expect(screen.queryAllByRole('button')).toHaveLength(0);
    expect(container.querySelector('filter')).toBeNull();

    const frontDark = screen.getByTestId('splash-layer-front-dark') as HTMLElement;
    expect(Number(frontDark.style.opacity)).toBeGreaterThan(0.95);
    expect(frontDark.style.clipPath).toContain('inset(0%');

    // 2150 ms: Bi-LED mercekler tam keskinliğinde
    rerender(<StartupSplashOverlay open={true} onFinish={onFinish} freezeAtMs={2150} />);
    expect(root).toHaveAttribute('data-scene', 'front-sharp');
    expect(screen.getByTestId('splash-layer-front-dark')).toHaveStyle({ opacity: '1' });
    expect(screen.getByTestId('splash-layer-front-lit')).toHaveStyle({ opacity: '0' });

    // 3100 ms: Ön yüz doğal aydınlanmış
    rerender(<StartupSplashOverlay open={true} onFinish={onFinish} freezeAtMs={3100} />);
    expect(root).toHaveAttribute('data-scene', 'front-lit');
    expect(
      Number((screen.getByTestId('splash-layer-front-lit') as HTMLElement).style.opacity)
    ).toBeGreaterThan(0.6);

    // 4050 ms: Siyah dip kesimi sonrası doğrudan yan profil belirmiş
    rerender(<StartupSplashOverlay open={true} onFinish={onFinish} freezeAtMs={4050} />);
    expect(root).toHaveAttribute('data-scene', 'side-lit');
    expect(screen.getByTestId('splash-scene-front')).toHaveStyle({ opacity: '0' });
    expect(screen.getByTestId('splash-scene-side')).toHaveStyle({ opacity: '1' });
    expect(screen.getByTestId('splash-layer-side-driving')).toHaveStyle({ opacity: '0' });

    // 5800 ms: Dual-Band paralaksla yolda akıcı sürüş
    rerender(<StartupSplashOverlay open={true} onFinish={onFinish} freezeAtMs={5800} />);
    expect(root).toHaveAttribute('data-scene', 'side-driving');
    expect(screen.getByTestId('splash-layer-side-driving')).toHaveStyle({ opacity: '1' });
    expect(container.textContent?.trim()).toBe('');
  });

  it('Escape tuşu ile sessizce kapanır ve yeniden açıldığında tekrar Escape ile kapanabilir', () => {
    const onFinish = vi.fn();
    const { rerender } = render(
      <StartupSplashOverlay open={true} onFinish={onFinish} freezeAtMs={2150} />
    );

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onFinish).toHaveBeenCalledTimes(1);

    rerender(<StartupSplashOverlay open={false} onFinish={onFinish} freezeAtMs={2150} />);
    rerender(<StartupSplashOverlay open={true} onFinish={onFinish} freezeAtMs={2150} />);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onFinish).toHaveBeenCalledTimes(2);
  });
});
