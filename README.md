# NYC Bike Network & Bike Priority Districts

An interactive web map of New York City's bike lanes, symbolized by NYC DOT facility class, with census and bike-network statistics for the city's ten **Bike Priority Districts**.

**Project page:** https://YOUR-USERNAME.github.io/nyc-bike-map/
**Full-screen map:** https://YOUR-USERNAME.github.io/nyc-bike-map/map.html

<!-- Add a screenshot: save one as images/screenshot.png and uncomment the next line -->
<!-- ![Map screenshot](images/screenshot.png) -->

## Features

- **Bike lanes by facility class:** protected/off-street paths (Class I), painted lanes (Class II), shared routes (Class III, dashed) and links. Toggle each class on or off.
- **Time slider:** show only lanes installed through a given year, with a one-click jump to 2014, when Vision Zero began. Mileage totals update as you slide.
- **Bike Priority Districts:** click a district for population, income, age, bike lane miles, the share of streets with bike lanes, and a bar showing its lane mix.
- **Choropleth shading:** shade the districts by bike lane coverage, lane miles per resident, median income, or the share of low-income households.
- **Lane details:** click any lane for its street, the segment it covers, its facility type and the year it was installed.
- **Crashes:** every crash since 2014 where a cyclist or pedestrian was injured or killed, plus every fatal crash (Brooklyn and Queens). Fatal crashes show an icon for who died: a person, a bike or a car. A heat map at city scale that turns into clickable, color-coded crashes as you zoom in, linked to the year slider.
- **Road safety by district:** cyclists and pedestrians injured or killed, people killed, and injury rates per resident and per street mile, as pop-up stats and shading options.
- Community districts with labels, and Light and Roads basemaps.
- Switch between miles and kilometers.
- Mobile-friendly layout.

## Data

| Layer | Source |
|---|---|
| Bike routes | NYC DOT, [NYC Open Data](https://opendata.cityofnewyork.us/) (*New York City Bike Routes*) |
| Borough boundaries | NYC Department of City Planning, NYC Open Data |
| Community districts | NYC Department of City Planning, NYC Open Data |
| Crashes | NYPD, *Motor Vehicle Collisions – Crashes*, NYC Open Data (2014 onward, Brooklyn & Queens) |
| Bike Priority Districts | NYC DOT Bike Priority Districts, joined to U.S. Census 2020 and ACS household income data |

### Data preparation

`scripts/prepare_data.py` turns the raw downloads into small, web-ready GeoJSON files:

- keeps only **current** bike routes (retired segments removed) and drops duplicate records
- trims each layer to the fields the map uses
- calculates derived fields, such as the share of households earning under $25k, lane miles per 10,000 residents, and the lane mix by class
- simplifies boundary shapes and rounds coordinates to about 1 m, cutting the file sizes sharply
- filters ~838,000 crash records down to ~83,600 that involve an injured or killed cyclist or pedestrian, or a death, and drops crashes with no location
- writes the crash file in a compact form (short field names, repeated text moved to a lookup list, empty values left out), cutting it from 30 MB to 14 MB
- counts crashes inside each priority district with a spatial join and calculates injury rates
- measures network totals in NY State Plane (EPSG:2263) so lengths are accurate

To rebuild the data:

```bash
pip install -r requirements.txt
python scripts/prepare_data.py
```

Raw files go in `data/raw/`. The NYC Open Data downloads (`bike_routes.geojson`, `borough_boundaries.geojson`, `community_districts.geojson`, `crashes.csv`) aren't committed because of their size; download them from NYC Open Data and save them under those names. `bicycle_priority_areas.geojson` (districts already joined to census data) is included.

## Built with

- [Mapbox GL JS](https://docs.mapbox.com/mapbox-gl-js/) and the Mapbox Standard style
- Python, GeoPandas and Shapely for data processing
- Plain HTML, CSS and JavaScript (no build step), hosted on GitHub Pages

## Files

- `index.html`, `css/page.css`, `js/page.js`: the project page (write-up, findings, charts, embedded map)
- `map.html`, `css/style.css`, `js/map.js`, `js/config.js`: the interactive map
- `scripts/prepare_data.py`: the data pipeline; `data/`: its outputs

## Run it locally

```bash
python -m http.server 8000
# then open http://localhost:8000
```

Put your Mapbox public token in `js/config.js`.
