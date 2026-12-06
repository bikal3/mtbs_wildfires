"""Figures written into the Research page by hand must still match the data."""
import json
from pathlib import Path
from statistics import median

SITE = Path(__file__).resolve().parent.parent / 'site'


def test_research_figures_match_the_events():
    events = json.loads((SITE / 'assets' / 'events.json').read_text(encoding='utf-8'))
    text = ' '.join((SITE / 'research.html').read_text(encoding='utf-8').split())

    def era(first, last):
        return [e for e in events if first <= e['year'] <= last]

    def pct(rows, test):
        return round(100 * sum(map(test, rows)) / len(rows))

    def month(e):
        return int(e['ig_date'][5:7])

    def summer(e):
        return 6 <= month(e) <= 9

    high = [e for e in events if e['severity'] == 'High']
    low = [e for e in events if e['severity'] == 'Low']
    acres_pct = round(100 * sum(e['acres'] for e in high) / sum(e['acres'] for e in events))
    counts = [sum(e['severity'] == 'High' for e in era(*y))
              for y in ((1984, 1999), (2000, 2009), (2010, 2022))]
    late = [e for e in high if month(e) >= 10]
    dry = lambda e: e['min_humidity_pct'] < 15
    temp = lambda rows: median(e['max_temp_c'] for e in rows)
    humidity = lambda rows: median(e['min_humidity_pct'] for e in rows)

    for phrase in (
        f'{acres_pct}% of all acres burned',
        f'{counts[0]} in 1984–1999, {counts[1]} in 2000–2009, and {counts[2]} in 2010–2022',
        f'below 15% during {pct(high, dry)}% of high-severity fires, against {pct(low, dry)}% of low-severity',
        f'{temp(high):.1f}°C and {temp(low):.1f}°C',
        f'{pct(era(2010, 2022), summer)}% started in June–September in 2010–2022, '
        f'up from {pct(era(1984, 1999), summer)}% in 1984–1999',
        f'of the {len(high)} high-severity fires',
        f'was {humidity(high):g}% for high-severity fires and {humidity(low):g}% for low-severity',
    ):
        assert phrase in text, f'research.html should say: {phrase}'
    assert len(late) == 5 and {'CEDAR', 'THOMAS', 'CAMP'} <= {e['event_name'] for e in late}
