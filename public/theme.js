(() => {
  const options = [
    { id: 'blue', name: '清透蓝白', description: '明亮清爽 · 清晰的蓝色重点', background: '#f4f7fc' },
    { id: 'graphite', name: '石墨黑金', description: '低调深色 · 温暖的金色点缀', background: '#111317' },
    { id: 'paper', name: '暖白墨色', description: '柔和纸感 · 克制的中性色', background: '#f5f4f1' },
    { id: 'navy', name: '深海蓝', description: '深蓝底色 · 明晰的蓝色曲线', background: '#0c1828' },
  ];
  const fallback = 'navy';
  const find = id => options.find(theme => theme.id === id);
  function apply(id) {
    const theme = find(id) || find(fallback);
    document.documentElement.dataset.theme = theme.id;
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme.background);
    window.dispatchEvent(new CustomEvent('guanlan-theme-change', { detail: { theme } }));
  }
  window.GuanlanThemes = Object.freeze({ options, apply, current: () => find(document.documentElement.dataset.theme) || find(fallback) });
})();
