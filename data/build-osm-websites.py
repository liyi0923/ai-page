"""Build the public ODbL venue website snapshot from the source Overpass JSON."""
import argparse
import json
from pathlib import Path
from urllib.parse import urlsplit

BOXES = ((34.56, 135.36, 34.79, 135.63), (34.89, 135.64, 35.10, 135.87), (34.61, 135.70, 34.74, 135.88))
KEYS = ('website', 'contact:website')
QUERY = '[out:json][timeout:55];(' + ''.join(
    'nwr["name"]["{}"]({});'.format(key, ','.join(map(str, box)))
    for box in BOXES for key in KEYS
) + ');out tags center;'

def build(raw):
    rows = []
    for entry in raw['elements']:
        tags = entry['tags']
        point = entry.get('center', entry)
        if 'lat' not in point or 'lon' not in point:
            continue
        names = sorted({tags[key].strip() for key in ('name', 'name:ja', 'name:en', 'name:zh', 'name:zh-Hant',
                                                        'official_name', 'alt_name')
                        if tags.get(key) and 2 <= len(tags[key].strip()) <= 140})
        links = set()
        for key in KEYS:
            for value in tags.get(key, '').split(';'):
                try:
                    url = urlsplit(value.strip())
                    if url.scheme == 'https' and url.hostname and not url.username and not url.password and len(value) <= 420:
                        links.add(value.strip())
                except ValueError:
                    continue
        if not names or not links:
            continue
        address = tags.get('addr:full') or ' '.join(tags.get(key, '') for key in (
            'addr:postcode', 'addr:province', 'addr:city', 'addr:suburb', 'addr:quarter', 'addr:street', 'addr:housenumber'
        )).strip()
        rows.append([entry['type'][0] + str(entry['id']), round(point['lat'], 6), round(point['lon'], 6), names,
                     sorted(links), address[:240]])
    return {'date': raw['osm3s']['timestamp_osm_base'][:10], 'source': 'OpenStreetMap via Overpass API',
            'credit': '© OpenStreetMap contributors', 'license': 'https://opendatacommons.org/licenses/odbl/1-0/',
            'copyright': 'https://www.openstreetmap.org/copyright', 'query': QUERY, 'places': sorted(rows)}

if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source', type=Path)
    parser.add_argument('dest', type=Path)
    args = parser.parse_args()
    with args.source.open() as stream:
        raw = json.load(stream)
    if raw.get('remark'):
        raise SystemExit(raw['remark'])
    args.dest.write_text(json.dumps(build(raw), ensure_ascii=False, separators=(',', ':')) + '\n')
