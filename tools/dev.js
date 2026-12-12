'use strict';
// Sobe os simuladores (AIS, ADS-B, trânsito e ônibus) e o servidor juntos, sem chave nem internet: npm run dev
const { fork } = require('child_process');
const path = require('path');
const root = path.join(__dirname, '..');
const mockAis = fork(path.join(__dirname, 'mock-aisstream.js'), { cwd: root });
const mockAdsb = fork(path.join(__dirname, 'mock-adsb.js'), { cwd: root });
const mockCity = fork(path.join(__dirname, 'mock-city.js'), { cwd: root });
const server = fork(path.join(root, 'server.js'), {
  cwd: root,
  env: {
    ...process.env,
    AIS_UPSTREAM_URL: 'ws://localhost:9999', AISSTREAM_API_KEY: 'teste-local',
    ADSB_URL: 'http://localhost:9998/v2/point/{lat}/{lon}/{r}', ADSB_POLL_S: '3',
    OPENSKY_CLIENT_ID: 'teste', OPENSKY_CLIENT_SECRET: 'teste', OPENSKY_POLL_S: '10',
    OPENSKY_TOKEN_URL: 'http://localhost:9998/opensky/token', OPENSKY_URL: 'http://localhost:9998/opensky/states/all',
    TOMTOM_API_KEY: 'teste-local', TRAFFIC_URL: 'http://localhost:9997/maps/orbis/traffic/flow/vector/tile/{z}/{x}/{y}', TRAFFIC_POLL_S: '30',
    TOMTOM_USAGE_FILE: path.join(root, 'data', 'tomtom-usage-teste.json'),
    TOMTOM_V4_URL: 'http://localhost:9997/traffic/map/4/tile/flow/relative/{z}/{x}/{y}.pbf',
    STM_API_KEY: 'teste-local', STM_GTFSRT_URL: 'http://localhost:9997/vehiclePositions', BUS_POLL_S: '10',
    STM_STATUS_URL: 'http://localhost:9997/etatservice', STM_STATUS_POLL_S: '30',
    PARK_THEMEPARKS_URL: 'http://localhost:9997/laronde-live', PARK_QUEUETIMES_URL: 'http://localhost:9997/laronde-live', PARK_POLL_S: '60',
    WEATHER_URL: 'http://localhost:9997/weather', ROADWORK_URL: 'http://localhost:9997/roadworks-cifs', GTFS_FEEDS: 'teste|stm|http://localhost:9997/gtfs-test.zip', GTFS_DIR: 'data/gtfs-teste',
    ATC_PLS_URL: 'http://localhost:9997/liveatc/play/{mount}.pls', ATC_CACHE_FILE: path.join(root, 'data', 'liveatc-teste.json'),
    CAM_MTMD_URL: 'http://localhost:9997/cameras-mtmd.geojson', CAM_VDM_URL: 'http://localhost:9997/cameras-vdm.json',
  },
});
const stop = () => { mockAis.kill(); mockAdsb.kill(); mockCity.kill(); server.kill(); process.exit(0); };
process.on('SIGINT', stop); process.on('SIGTERM', stop);
server.on('exit', stop);
