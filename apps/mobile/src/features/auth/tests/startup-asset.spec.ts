const animation = require('../../../../assets/auth/startup.json');
describe('Bundled Lottie startup asset', () => {
  it('has a finite single-cycle duration below the fallback timeout', () => {
    expect(animation.fr).toBeGreaterThan(0);
    const duration = (animation.op - animation.ip) / animation.fr;
    expect(duration).toBeGreaterThan(0);
    expect(duration).toBeLessThan(3.5);
    expect(animation.layers.length).toBeGreaterThan(0);
  });
  it('does not embed generated images or require remote assets/fonts', () => {
    expect(animation.assets).toEqual([]);
    expect(animation.fonts).toBeUndefined();
    expect(JSON.stringify(animation)).not.toMatch(/https?:|lens-hero|data:image/);
  });
});
