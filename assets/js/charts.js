/*
 * TA-25N LAB — gráficos da interface (Chart.js) e gráficos vetoriais do
 * relatório. Depende de core.js (TACore) e chart.umd.min.js (Chart.js).
 */
(function (global) {
  'use strict';

  const C = global.TACore;

  const COLORS = {
    ink: '#173042',
    muted: '#647a8a',
    grid: '#e4edf2',
    zero: '#93a8b6',
    pass: '#0f9d87',
    warn: '#d69414',
    fail: '#d34a4a',
    band: 'rgba(15, 157, 135, 0.09)',
    bandLine: '#8fcbbc',
    blue: '#0b6e99',
    purple: '#7651a8',
    soft: '#f6fafc',
    tol: '#8a9eab',
    tolerance: '#1a9a82'
  };

  const registry = new Map();
  let defaultsApplied = false;

  function hasChart() {
    return typeof global.Chart !== 'undefined';
  }

  function applyDefaults() {
    if (defaultsApplied || !hasChart()) return;
    defaultsApplied = true;
    const Chart = global.Chart;
    Chart.defaults.font.family = '"Segoe UI", Inter, system-ui, Arial, sans-serif';
    Chart.defaults.font.size = 11;
    Chart.defaults.color = COLORS.muted;
    Chart.defaults.borderColor = COLORS.grid;
    Chart.defaults.animation.duration = 420;
    Chart.defaults.plugins.legend.labels.usePointStyle = true;
    Chart.defaults.plugins.legend.labels.boxWidth = 8;
    Chart.defaults.plugins.legend.labels.boxHeight = 8;
    Chart.defaults.plugins.legend.labels.padding = 16;
    Chart.defaults.plugins.tooltip.backgroundColor = '#0b2b3c';
    Chart.defaults.plugins.tooltip.titleColor = '#ffffff';
    Chart.defaults.plugins.tooltip.bodyColor = '#d9e9ef';
    Chart.defaults.plugins.tooltip.padding = 10;
    Chart.defaults.plugins.tooltip.cornerRadius = 8;
    Chart.defaults.plugins.tooltip.displayColors = true;
    Chart.defaults.plugins.tooltip.boxPadding = 4;
  }

  function destroy(id) {
    if (registry.has(id)) {
      try { registry.get(id).destroy(); } catch (error) { /* ignore */ }
      registry.delete(id);
    }
  }

  function mount(id, config) {
    if (!hasChart()) {
      const canvas = document.getElementById(id);
      if (canvas && canvas.parentNode) {
        canvas.parentNode.innerHTML = '<div class="chart-unavailable">Chart.js não carregado. Abra a interface pelo servidor local.</div>';
      }
      return null;
    }
    applyDefaults();
    destroy(id);
    const canvas = document.getElementById(id);
    if (!canvas) return null;
    const chart = new global.Chart(canvas.getContext('2d'), config);
    registry.set(id, chart);
    return chart;
  }

  function esc(value) {
    return C ? C.escapeHTML(value) : String(value == null ? '' : value);
  }

  function nf(value, digits) {
    if (!Number.isFinite(Number(value))) return '—';
    return new Intl.NumberFormat('pt-BR', {
      minimumFractionDigits: digits == null ? 2 : digits,
      maximumFractionDigits: digits == null ? 2 : digits
    }).format(Number(value));
  }

  function fmtSigned(value, digits) {
    if (!Number.isFinite(Number(value))) return '—';
    return (Number(value) > 0 ? '+' : '') + nf(value, digits == null ? 2 : digits);
  }

  function unitOf(result) {
    return (result && result.session && result.session.instrument.unit) || '°C';
  }

  function dateShort(iso) {
    if (!iso) return '—';
    const m = String(iso).match(/^(\d{4})-(\d{2})-(\d{2})/);
    return m ? m[3] + '/' + m[2] : String(iso);
  }

  function dateLong(iso) {
    if (!iso) return '—';
    const m = String(iso).match(/^(\d{4})-(\d{2})-(\d{2})/);
    return m ? m[3] + '/' + m[2] + '/' + m[1] : String(iso);
  }

  function pointColor(point) {
    if (point.status === 'fail') return COLORS.fail;
    if (point.status === 'warn') return COLORS.warn;
    if (point.status === 'pass') return COLORS.pass;
    return COLORS.muted;
  }

  function chartStatusLabel(point) {
    if (point.status === 'fail') return 'Não conforme';
    if (point.status === 'warn') return 'Atenção';
    if (point.status === 'pass') return 'Conforme';
    return 'Sem avaliação';
  }

  function emptyConfig(message) {
    return {
      type: 'bar',
      data: { labels: [], datasets: [] },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { display: false },
          tooltip: { enabled: false },
          emptyState: { message: message }
        }
      },
      plugins: [emptyStatePlugin]
    };
  }

  const emptyStatePlugin = {
    id: 'emptyState',
    afterDraw(chart) {
      if (chart.data.labels && chart.data.labels.length) return;
      const message = chart.options.plugins.emptyState.message || 'Sem dados para exibir.';
      const { ctx, chartArea } = chart;
      if (!chartArea) return;
      ctx.save();
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#8ca0ad';
      ctx.font = '12px "Segoe UI", Arial, sans-serif';
      const lines = String(message).split('\n');
      const centerX = (chartArea.left + chartArea.right) / 2;
      const centerY = (chartArea.top + chartArea.bottom) / 2;
      lines.forEach(function (line, index) {
        ctx.fillText(line, centerX, centerY + (index - (lines.length - 1) / 2) * 19);
      });
      ctx.restore();
    }
  };

  function centerTextPlugin(title, subtitle, color) {
    return {
      id: 'centerText',
      // Desenha antes do tooltip para manter sua caixa acima do texto central.
      afterDatasetsDraw(chart) {
        if (!chart.chartArea) return;
        const { ctx, chartArea } = chart;
        const x = (chartArea.left + chartArea.right) / 2;
        const y = (chartArea.top + chartArea.bottom) / 2;
        ctx.save();
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = color || COLORS.ink;
        ctx.font = '700 26px "Segoe UI", Arial, sans-serif';
        ctx.fillText(title, x, y - 6);
        ctx.fillStyle = COLORS.muted;
        ctx.font = '600 10px "Segoe UI", Arial, sans-serif';
        ctx.fillText(String(subtitle || '').toUpperCase(), x, y + 17);
        ctx.restore();
      }
    };
  }

  function axisUnit(unit) {
    return function (value) {
      return nf(value, Math.abs(Number(value)) < 1 ? 2 : 1);
    };
  }

  /* ------------------------------------------------------------------ */
  /* Gráfico 1 — desvio por ponto                                        */
  /* ------------------------------------------------------------------ */

  function deviation(id, result) {
    const points = ((result && result.points) || []).filter(function (p) { return p.valid; });
    if (!points.length) {
      return mount(id, emptyConfig('Importe uma aferição para visualizar\no desvio por ponto de temperatura.'));
    }
    const unit = unitOf(result);
    const refs = points.map(function (p) { return p.ref; });
    let xMin = Math.min.apply(null, refs);
    let xMax = Math.max.apply(null, refs);
    if (xMin === xMax) { xMin -= 5; xMax += 5; }

    const maxTol = Math.max.apply(null, points.map(function (p) { return p.tolerance || 0; }).concat([0.01]));
    const maxAbs = Math.max.apply(null, points.map(function (p) { return Math.abs(p.error); }).concat([maxTol * 1.2, 0.1]));
    const yAbs = maxAbs * 1.28;

    const upPoints = points.filter(function (p) { return p.direction !== 'down'; }).map(function (p) {
      return { x: p.ref, y: p.error, point: p };
    });
    const downPoints = points.filter(function (p) { return p.direction === 'down'; }).map(function (p) {
      return { x: p.ref, y: p.error, point: p };
    });

    const band = toleranceBand(points);
    if (band.length === 1) {
      band.unshift({ x: xMin, y: band[0].y });
      band.push({ x: xMax, y: band[0].y });
    }
    const bandLow = band.map(function (p) { return { x: p.x, y: -p.y }; });

    return mount(id, {
      type: 'scatter',
      data: {
        datasets: [
          {
            label: 'Tolerância',
            data: band,
            type: 'line',
            borderColor: COLORS.bandLine,
            borderWidth: 1.2,
            borderDash: [6, 4],
            pointRadius: 0,
            fill: { target: 1, above: COLORS.band, below: COLORS.band },
            order: 10
          },
          {
            label: 'Limite inferior',
            data: bandLow,
            type: 'line',
            borderColor: COLORS.bandLine,
            borderWidth: 1.2,
            borderDash: [6, 4],
            pointRadius: 0,
            order: 10
          },
          {
            label: 'Zero',
            data: [{ x: xMin, y: 0 }, { x: xMax, y: 0 }],
            type: 'line',
            borderColor: COLORS.zero,
            borderWidth: 1,
            pointRadius: 0,
            order: 9
          },
          {
            label: 'Subida',
            data: upPoints,
            pointRadius: 5,
            pointHoverRadius: 7,
            pointBorderWidth: 1.5,
            pointBorderColor: '#ffffff',
            pointBackgroundColor: upPoints.map(function (item) { return pointColor(item.point); }),
            backgroundColor: COLORS.blue,
            showLine: false,
            clip: false,
            order: 2
          },
          {
            label: 'Descida',
            data: downPoints,
            pointStyle: 'rect',
            pointRadius: 5,
            pointHoverRadius: 7,
            pointBorderWidth: 1.5,
            pointBorderColor: '#ffffff',
            pointBackgroundColor: downPoints.map(function (item) { return pointColor(item.point); }),
            backgroundColor: COLORS.purple,
            showLine: false,
            clip: false,
            order: 1
          }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        interaction: { mode: 'nearest', intersect: true },
        layout: { padding: { top: 8, right: 12 } },
        scales: {
          x: {
            min: xMin,
            max: xMax,
            title: { display: true, text: 'Temperatura de referência (' + unit + ')', color: COLORS.muted, font: { size: 11, weight: '600' } },
            grid: { color: COLORS.grid, drawTicks: false },
            border: { color: '#cfdde5' },
            ticks: { callback: axisUnit(unit), maxTicksLimit: 8, padding: 6 }
          },
          y: {
            min: -yAbs,
            max: yAbs,
            title: { display: true, text: 'Desvio (' + unit + ')', color: COLORS.muted, font: { size: 11, weight: '600' } },
            grid: { color: COLORS.grid, drawTicks: false },
            border: { color: '#cfdde5' },
            ticks: { callback: axisUnit(unit), maxTicksLimit: 7, padding: 6 }
          }
        },
        plugins: {
          legend: {
            position: 'top',
            align: 'end',
            labels: {
              filter: function (item) {
                return ['Subida', 'Descida', 'Tolerância'].indexOf(item.text) >= 0;
              }
            }
          },
          tooltip: {
            callbacks: {
              title: function (items) {
                const p = items[0] && items[0].raw && items[0].raw.point;
                return p ? 'Ponto ' + (p.index + 1) + ' · ' + nf(p.ref, 2) + ' ' + unit : '';
              },
              label: function (context) {
                const p = context.raw && context.raw.point;
                if (!p) return context.dataset.label;
                return [
                  'Encontrado: ' + nf(p.measured, 2) + ' ' + unit,
                  'Desvio: ' + fmtSigned(p.error, 2) + ' ' + unit,
                  'Tolerância: ±' + nf(p.tolerance, 2) + ' ' + unit,
                  'Situação: ' + chartStatusLabel(p)
                ];
              }
            }
          }
        }
      }
    });
  }

  /* ------------------------------------------------------------------ */
  /* Gráfico 2 — evolução histórica                                      */
  /* ------------------------------------------------------------------ */

  function dateDay(value) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value || '')) return NaN;
    const time = Date.parse(value + 'T00:00:00Z');
    return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value ? time / 86400000 : NaN;
  }

  function datedHistory(history) {
    return (history || []).filter(function (row) {
      return Number.isFinite(dateDay(row.record.environment.date));
    }).sort(function (a, b) {
      return dateDay(a.record.environment.date) - dateDay(b.record.environment.date);
    });
  }

  function toleranceBand(points) {
    return points.filter(function (p) { return Number.isFinite(p.tolerance) && p.tolerance >= 0; })
      .map(function (p) { return { x: p.ref, y: p.tolerance }; })
      .sort(function (a, b) { return a.x - b.x; })
      .filter(function (p, i, rows) { return !i || p.x !== rows[i - 1].x || p.y !== rows[i - 1].y; });
  }

  function evolution(id, history) {
    const rows = datedHistory(history);
    if (!rows.length) {
      return mount(id, emptyConfig('Selecione um instrumento com histórico\npara visualizar a evolução dos desvios.'));
    }
    const unit = rows[rows.length - 1].record.instrument.unit || '°C';
    const days = rows.map(function (row) { return dateDay(row.record.environment.date); });
    const origin = days[0];
    const elapsed = days.map(function (day) { return day - origin; });
    const maxSeries = rows.map(function (row) {
      return row.metrics.summary.maxError == null ? null : Math.abs(row.metrics.summary.maxError);
    });
    const meanSeries = rows.map(function (row) {
      return row.metrics.summary.meanAbsError == null ? null : Math.abs(row.metrics.summary.meanAbsError);
    });
    const toleranceSeries = rows.map(function (row) {
      return Number.isFinite(row.metrics.summary.maxTolerance) ? row.metrics.summary.maxTolerance : null;
    });

    const datasets = [
      {
        label: 'Maior desvio absoluto',
        data: maxSeries,
        borderColor: COLORS.blue,
        backgroundColor: COLORS.blue,
        pointBackgroundColor: rows.map(function (row) {
          const status = row.metrics.summary.conformity;
          return status === 'nao_conforme' ? COLORS.fail : status === 'conforme_atencao' ? COLORS.warn : COLORS.pass;
        }),
        pointBorderColor: '#ffffff',
        pointBorderWidth: 2,
        pointRadius: 5,
        pointHoverRadius: 7,
        borderWidth: 2.2,
        tension: 0.28,
        fill: false
      },
      {
        label: 'Desvio absoluto médio',
        data: meanSeries,
        borderColor: COLORS.purple,
        backgroundColor: COLORS.purple,
        pointBackgroundColor: '#ffffff',
        pointBorderColor: COLORS.purple,
        pointBorderWidth: 1.8,
        pointRadius: 3.5,
        pointHoverRadius: 6,
        borderWidth: 1.7,
        borderDash: [5, 4],
        tension: 0.28,
        fill: false
      },
      {
        label: 'Tolerância',
        data: toleranceSeries,
        borderColor: COLORS.bandLine,
        backgroundColor: COLORS.band,
        pointRadius: 0,
        borderWidth: 1.2,
        borderDash: [7, 4],
        tension: 0,
        fill: false
      }
    ];

    if (rows.length >= 3) {
      let sx = 0, sy = 0, sxx = 0, sxy = 0;
      const valid = maxSeries.filter(function (v) { return Number.isFinite(v); });
      if (valid.length >= 3) {
        maxSeries.forEach(function (v, i) {
          if (!Number.isFinite(v)) return;
          const x = elapsed[i];
          sx += x; sy += v; sxx += x * x; sxy += x * v;
        });
        const n = valid.length;
        const denom = n * sxx - sx * sx;
        if (Math.abs(denom) > 1e-9) {
          const slope = (n * sxy - sx * sy) / denom;
          const intercept = (sy - slope * sx) / n;
          datasets.push({
            label: 'Tendência por dia',
            data: rows.map(function (_, i) { return intercept + slope * elapsed[i]; }),
            borderColor: '#b6c8d2',
            backgroundColor: '#b6c8d2',
            borderWidth: 1.2,
            borderDash: [2, 4],
            pointRadius: 0,
            tension: 0,
            fill: false
          });
        }
      }
    }

    datasets.forEach(function (dataset) {
      dataset.data = dataset.data.map(function (y, i) { return { x: days[i], y: y }; });
    });
    return mount(id, {
      type: 'line',
      data: { datasets: datasets },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        interaction: { mode: 'index', intersect: false },
        layout: { padding: { top: 8, right: 12 } },
        scales: {
          x: {
            type: 'linear',
            title: { display: true, text: 'Data da aferição' },
            grid: { display: false },
            border: { color: '#cfdde5' },
            ticks: { color: COLORS.muted, maxRotation: 0, autoSkipPadding: 16, callback: function (v) { return dateShort(new Date(v * 86400000).toISOString().slice(0, 10)); } }
          },
          y: {
            beginAtZero: true,
            suggestedMax: Math.max.apply(null, maxSeries.concat([1])) * 1.22,
            title: { display: true, text: 'Desvio absoluto (' + unit + ')', color: COLORS.muted, font: { size: 11, weight: '600' } },
            grid: { color: COLORS.grid, drawTicks: false },
            border: { display: false },
            ticks: { callback: axisUnit(unit), maxTicksLimit: 6, padding: 6 }
          }
        },
        plugins: {
          legend: { position: 'top', align: 'end' },
          tooltip: {
            callbacks: {
              title: function (items) { return items.length ? dateShort(rows[items[0].dataIndex].record.environment.date) : ''; },
              label: function (context) {
                return context.dataset.label + ': ' + nf(context.parsed.y, 2) + ' ' + unit;
              },
              afterBody: function (items) {
                const row = rows[items[0].dataIndex];
                if (!row) return '';
                return 'Situação: ' + (row.metrics.summary.conformity === 'nao_conforme' ? 'Não conforme' :
                  row.metrics.summary.conformity === 'conforme_atencao' ? 'Conforme com atenção' : row.metrics.summary.conformity === 'conforme' ? 'Conforme' : 'Inconclusivo');
              }
            }
          }
        }
      }
    });
  }

  /* ------------------------------------------------------------------ */
  /* Gráfico 3 — conformidade                                            */
  /* ------------------------------------------------------------------ */

  function compliance(id, data, compact) {
    const conform = Number(data && data.conform) || 0;
    const non = Number(data && data.non) || 0;
    const total = conform + non;
    if (!total) {
      return mount(id, emptyConfig('Sem aferições no período selecionado.'));
    }
    const pct = total ? conform / total * 100 : 0;
    const tone = pct >= 95 ? COLORS.pass : pct >= 85 ? COLORS.warn : COLORS.fail;

    return mount(id, {
      type: 'doughnut',
      data: {
        labels: ['Conformes', 'Não conformes'],
        datasets: [{
          data: [conform, non],
          backgroundColor: [COLORS.pass, COLORS.fail],
          borderColor: '#ffffff',
          borderWidth: 3,
          hoverOffset: 4
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        cutout: compact ? '72%' : '70%',
        layout: { padding: 6 },
        plugins: {
          legend: {
            position: 'bottom',
            labels: {
              usePointStyle: true,
              pointStyle: 'circle',
              boxWidth: 8,
              boxHeight: 8,
              padding: 16,
              generateLabels: function (chart) {
                const dataset = chart.data.datasets[0] || {};
                return (chart.data.labels || []).map(function (label, index) {
                  const value = Number((dataset.data || [])[index]) || 0;
                  const background = Array.isArray(dataset.backgroundColor)
                    ? dataset.backgroundColor[index]
                    : dataset.backgroundColor;
                  return {
                    text: label + ' · ' + value,
                    fillStyle: background,
                    strokeStyle: background,
                    lineWidth: 0,
                    pointStyle: 'circle',
                    hidden: !chart.getDataVisibility(index),
                    index: index
                  };
                });
              }
            }
          },
          tooltip: {
            callbacks: {
              label: function (context) {
                const value = context.parsed || 0;
                return context.label + ': ' + value + ' (' + nf(total ? value / total * 100 : 0, 1) + '%)';
              }
            }
          }
        }
      },
      plugins: [centerTextPlugin(nf(pct, 1) + '%', 'conformidade', tone)]
    });
  }

  /* ------------------------------------------------------------------ */
  /* Painel — volume mensal e conformidade                               */
  /* ------------------------------------------------------------------ */

  function monthly(id, months) {
    const rows = months || [];
    if (!rows.length) return mount(id, emptyConfig('Sem histórico mensal para exibir.'));
    return mount(id, {
      type: 'bar',
      data: {
        labels: rows.map(function (row) { return row.label; }),
        datasets: [
          {
            label: 'Conformes',
            data: rows.map(function (row) { return row.conform; }),
            backgroundColor: 'rgba(15, 157, 135, 0.82)',
            hoverBackgroundColor: COLORS.pass,
            borderRadius: 5,
            borderSkipped: false,
            maxBarThickness: 26
          },
          {
            label: 'Não conformes',
            data: rows.map(function (row) { return row.non; }),
            backgroundColor: 'rgba(211, 74, 74, 0.78)',
            hoverBackgroundColor: COLORS.fail,
            borderRadius: 5,
            borderSkipped: false,
            maxBarThickness: 26
          }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        interaction: { mode: 'index', intersect: false },
        scales: {
          x: {
            stacked: true,
            grid: { display: false },
            border: { display: false },
            ticks: { color: COLORS.muted, font: { size: 10.5 } }
          },
          y: {
            stacked: true,
            beginAtZero: true,
            grid: { color: COLORS.grid, drawTicks: false },
            border: { display: false },
            ticks: { precision: 0, stepSize: 1, maxTicksLimit: 5, padding: 5 }
          }
        },
        plugins: {
          legend: { position: 'top', align: 'end' },
          tooltip: {
            callbacks: {
              label: function (context) { return context.dataset.label + ': ' + context.parsed.y; }
            }
          }
        }
      }
    });
  }

  /* ------------------------------------------------------------------ */
  /* SVG — relatório impresso                                            */
  /* ------------------------------------------------------------------ */

  function niceStep(span, target) {
    const rough = span / Math.max(target, 1);
    const mag = Math.pow(10, Math.floor(Math.log10(rough || 1)));
    const norm = rough / mag;
    let nice;
    if (norm <= 1) nice = 1;
    else if (norm <= 2) nice = 2;
    else if (norm <= 2.5) nice = 2.5;
    else if (norm <= 5) nice = 5;
    else nice = 10;
    return nice * mag;
  }

  function ticks(min, max, count) {
    if (!Number.isFinite(min) || !Number.isFinite(max) || min === max) return [min];
    const step = niceStep(max - min, count);
    const start = Math.ceil(min / step) * step;
    const out = [];
    for (let v = start; v <= max + step * 1e-6; v += step) {
      out.push(Math.abs(v) < step * 1e-9 ? 0 : Math.round(v * 1e9) / 1e9);
    }
    return out;
  }

  function svgText(x, y, value, opts) {
    const o = opts || {};
    return '<text x="' + x + '" y="' + y + '" ' +
      'font-family="Segoe UI, Arial, sans-serif" font-size="' + (o.size || 11) + '" ' +
      'fill="' + (o.fill || COLORS.muted) + '" ' +
      'text-anchor="' + (o.anchor || 'start') + '" ' +
      (o.weight ? 'font-weight="' + o.weight + '" ' : '') +
      (o.rotate ? 'transform="rotate(' + o.rotate + ' ' + x + ' ' + y + ')" ' : '') +
      '>' + esc(value) + '</text>';
  }

  function deviationSVG(result) {
    const points = ((result && result.points) || []).filter(function (p) { return p.valid; });
    if (!points.length) {
      return '<div class="report-chart-empty">Sem pontos para representar.</div>';
    }
    const unit = unitOf(result);
    const W = 720;
    const H = 300;
    const m = { l: 58, r: 18, t: 26, b: 46 };
    const iw = W - m.l - m.r;
    const ih = H - m.t - m.b;
    const refs = points.map(function (p) { return p.ref; });
    let xMin = Math.min.apply(null, refs);
    let xMax = Math.max.apply(null, refs);
    if (xMin === xMax) { xMin -= 5; xMax += 5; }
    const xPad = (xMax - xMin) * 0.05;
    xMin -= xPad;
    xMax += xPad;
    const maxTol = Math.max.apply(null, points.map(function (p) { return p.tolerance || 0; }).concat([0.01]));
    const maxAbs = Math.max.apply(null, points.map(function (p) { return Math.abs(p.error); }).concat([maxTol * 1.2, 0.1]));
    const yAbs = maxAbs * 1.3;

    function X(v) { return m.l + (v - xMin) / (xMax - xMin) * iw; }
    function Y(v) { return m.t + ih / 2 - (v / yAbs) * (ih / 2); }

    let svg = '<svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Desvio por ponto de temperatura" style="width:100%;height:auto;display:block">';
    svg += '<rect width="' + W + '" height="' + H + '" fill="#ffffff"/>';
    const band = toleranceBand(points);
    if (band.length === 1) {
      band.unshift({ x: xMin, y: band[0].y });
      band.push({ x: xMax, y: band[0].y });
    }
    if (band.length) {
      const upper = band.map(function (p) { return X(p.x) + ',' + Y(p.y); }).join(' ');
      const lower = band.map(function (p) { return X(p.x) + ',' + Y(-p.y); }).join(' ');
      svg += '<polygon points="' + upper + ' ' + band.slice().reverse().map(function (p) { return X(p.x) + ',' + Y(-p.y); }).join(' ') + '" fill="#edf8f5"/>';
      [upper, lower].forEach(function (line) {
        svg += '<polyline points="' + line + '" fill="none" stroke="' + COLORS.bandLine + '" stroke-width="1.2" stroke-dasharray="5 3"/>';
      });
      svg += svgText(m.l + 7, 14, 'Tolerância por ponto (' + unit + ')', { size: 9.5, fill: '#468f7e', weight: '600' });
    }

    ticks(-yAbs, yAbs, 4).forEach(function (v) {
      const y = Y(v);
      svg += '<line x1="' + m.l + '" y1="' + y + '" x2="' + (m.l + iw) + '" y2="' + y + '" stroke="' + COLORS.grid + '"/>';
      svg += svgText(m.l - 7, y + 3.5, nf(v, 2), { anchor: 'end', size: 9.5 });
    });
    ticks(xMin, xMax, 7).forEach(function (v) {
      const x = X(v);
      svg += '<line x1="' + x + '" y1="' + m.t + '" x2="' + x + '" y2="' + (m.t + ih) + '" stroke="' + COLORS.grid + '" opacity="0.7"/>';
      svg += svgText(x, m.t + ih + 15, nf(v, 1), { anchor: 'middle', size: 9.5 });
    });
    svg += '<line x1="' + m.l + '" y1="' + Y(0) + '" x2="' + (m.l + iw) + '" y2="' + Y(0) + '" stroke="' + COLORS.zero + '" stroke-width="1.1"/>';

    points.forEach(function (p) {
      const x = X(p.ref);
      const y = Y(p.error);
      const color = pointColor(p);
      const title = 'Ponto ' + (p.index + 1) + ' · Ref. ' + nf(p.ref, 2) + ' ' + unit +
        ' · Encontrado ' + nf(p.measured, 2) + ' · Desvio ' + fmtSigned(p.error, 2) + ' ' + unit;
      if (p.direction === 'down') {
        svg += '<g><title>' + esc(title) + '</title><rect x="' + (x - 3.7) + '" y="' + (y - 3.7) + '" width="7.4" height="7.4" fill="' + color + '" stroke="#ffffff" stroke-width="1.2"/></g>';
      } else {
        svg += '<g><title>' + esc(title) + '</title><circle cx="' + x + '" cy="' + y + '" r="4" fill="' + color + '" stroke="#ffffff" stroke-width="1.2"/></g>';
      }
    });

    svg += svgText(m.l + iw / 2, H - 8, 'Temperatura de referência (' + unit + ')', { anchor: 'middle', size: 9.5, fill: COLORS.ink, weight: '600' });
    svg += svgText(13, m.t + ih / 2, 'Desvio (' + unit + ')', { anchor: 'middle', size: 9.5, fill: COLORS.ink, weight: '600', rotate: -90 });
    svg += '</svg>';
    return svg;
  }

  function evolutionSVG(history) {
    const rows = datedHistory(history);
    if (!rows.length) return '<div class="report-chart-empty">Sem histórico para representar.</div>';
    const unit = rows[0].record.instrument.unit || '°C';
    const W = 720;
    const H = 250;
    const m = { l: 58, r: 20, t: 24, b: 48 };
    const iw = W - m.l - m.r;
    const ih = H - m.t - m.b;
    const maxValues = rows.map(function (row) {
      return row.metrics.summary.maxError == null ? 0 : Math.abs(row.metrics.summary.maxError);
    });
    const tolValues = rows.map(function (row) { return row.metrics.summary.maxTolerance || 0; });
    const top = Math.max.apply(null, maxValues.concat(tolValues).concat([0.1])) * 1.28;

    const days = rows.map(function (row) { return dateDay(row.record.environment.date); });
    const duration = days[days.length - 1] - days[0];
    function X(index) {
      return duration === 0 ? m.l + iw / 2 : m.l + (days[index] - days[0]) / duration * iw;
    }
    function Y(value) { return m.t + ih - (value / top) * ih; }

    let svg = '<svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Evolução histórica dos desvios" style="width:100%;height:auto;display:block">';
    svg += '<rect width="' + W + '" height="' + H + '" fill="#ffffff"/>';
    ticks(0, top, 4).forEach(function (v) {
      const y = Y(v);
      svg += '<line x1="' + m.l + '" y1="' + y + '" x2="' + (m.l + iw) + '" y2="' + y + '" stroke="' + COLORS.grid + '"/>';
      svg += svgText(m.l - 7, y + 3.5, nf(v, 2), { anchor: 'end', size: 9.5 });
    });

    let line = '';
    maxValues.forEach(function (value, index) {
      line += (index ? ' L' : 'M') + X(index) + ' ' + Y(value);
    });
    let tolLine = '';
    tolValues.forEach(function (value, index) {
      tolLine += (index ? ' L' : 'M') + X(index) + ' ' + Y(value);
    });
    if (rows.length > 1) {
      svg += '<path d="' + tolLine + '" fill="none" stroke="' + COLORS.bandLine + '" stroke-width="1.2" stroke-dasharray="6 4"/>';
      svg += '<path d="' + line + '" fill="none" stroke="' + COLORS.blue + '" stroke-width="2"/>';
    }
    rows.forEach(function (row, index) {
      const value = maxValues[index];
      const x = X(index);
      const y = Y(value);
      const status = row.metrics.summary.conformity;
      const color = status === 'nao_conforme' ? COLORS.fail : status === 'conforme_atencao' ? COLORS.warn : COLORS.pass;
      svg += '<circle cx="' + x + '" cy="' + y + '" r="4" fill="' + color + '" stroke="#ffffff" stroke-width="1.4"/>';
      svg += svgText(x, m.t + ih + 16, dateShort(row.record.environment.date), { anchor: 'middle', size: 9 });
      svg += svgText(x, y - 8, nf(value, 2), { anchor: 'middle', size: 8.5, fill: COLORS.ink, weight: '600' });
    });
    svg += svgText(m.l + iw / 2, H - 7, 'Data da aferição', { anchor: 'middle', size: 9.5, fill: COLORS.ink, weight: '600' });
    svg += svgText(13, m.t + ih / 2, 'Maior |desvio| (' + unit + ')', { anchor: 'middle', size: 9.5, fill: COLORS.ink, weight: '600', rotate: -90 });
    svg += svgText(W - 20, 13, 'Linha tracejada = tolerância', { anchor: 'end', size: 8.5, fill: COLORS.muted });
    svg += '</svg>';
    return svg;
  }

  function complianceSVG(data) {
    const conform = Number(data && data.conform) || 0;
    const non = Number(data && data.non) || 0;
    const total = conform + non;
    if (!total) return '<div class="report-chart-empty">Sem dados de conformidade.</div>';
    const pct = conform / total * 100;
    const tone = pct >= 95 ? COLORS.pass : pct >= 85 ? COLORS.warn : COLORS.fail;
    const W = 720;
    const H = 120;
    const barX = 120;
    const barW = W - barX - 30;
    const fillW = Math.max(0, Math.min(barW, barW * pct / 100));
    let svg = '<svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Conformidade" style="width:100%;height:auto;display:block">';
    svg += '<rect width="' + W + '" height="' + H + '" fill="#ffffff"/>';
    svg += svgText(10, 43, 'Conformidade', { size: 10, fill: COLORS.ink, weight: '600' });
    svg += svgText(10, 60, 'do período', { size: 8.5 });
    svg += '<rect x="' + barX + '" y="32" width="' + barW + '" height="22" rx="11" fill="#f0f4f6"/>';
    svg += '<rect x="' + barX + '" y="32" width="' + fillW + '" height="22" rx="11" fill="' + tone + '"/>';
    svg += svgText(barX, 82, 'Conformes: ' + conform, { size: 9, fill: COLORS.pass, weight: '600' });
    svg += svgText(barX + 120, 82, 'Não conformes: ' + non, { size: 9, fill: COLORS.fail, weight: '600' });
    svg += svgText(W - 30, 48, nf(pct, 1) + '%', { anchor: 'end', size: 16, fill: tone, weight: '700' });
    svg += '</svg>';
    return svg;
  }

  global.TACharts = {
    COLORS: COLORS,
    deviation: deviation,
    evolution: evolution,
    compliance: compliance,
    monthly: monthly,
    deviationSVG: deviationSVG,
    evolutionSVG: evolutionSVG,
    complianceSVG: complianceSVG,
    destroy: destroy,
    destroyAll: function () {
      Array.from(registry.keys()).forEach(destroy);
    }
  };
})(window);
