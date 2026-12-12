// Planta do terminal em metros, medida sobre a imagem de satélite (Esri World Imagery) e o OpenStreetMap.
// x corre ao longo do cais (para nor-nordeste, rumo de 30°), z negativo é o rio (lés-sudeste),
// z positivo vai para a cidade. O chão do terminal fica em y = 0.
// O terminal real é uma faixa de ~1,25 km por ~200 a 270 m; a maquete mostra um trecho de 464 m dele, no
// berço onde atracam os porta-contêineres, com o corte real: cais → avental → blocos de RTG paralelos ao cais
// → faixa interna (oficina, administração, vazios, portaria) → feixe de 4 linhas de trem + a linha do porto → rua.
export const QUAY_BEARING = 30;            // rumo real do cais (imagem de satélite e OSM), de sudoeste para nordeste
export const VIAU = { lat: 45.5518, lon: -73.5269 };
// borda do cais da Viau (lado do rio) tirada do polígono do terminal no OpenStreetMap (way 842371036):
// é aqui que procuramos navios atracados no AIS
export const VIAU_BERTH = [[45.5485, -73.5276], [45.5547, -73.5225]];
// ponto da borda do cais que corresponde a x = 0, z = 0 na maquete (meio do trecho acima)
export const QUAY0 = { lat: 45.5516, lon: -73.52505 };
// lat/lon → metros na maquete (x ao longo do cais, z para a cidade)
export function toLocal(lat, lon) {
  const dN = (lat - QUAY0.lat) * 110540, dE = (lon - QUAY0.lon) * 111320 * Math.cos(QUAY0.lat * Math.PI / 180), b = 30 * Math.PI / 180;
  return { x: dE * Math.sin(b) + dN * Math.cos(b), z: -(dE * Math.cos(b) - dN * Math.sin(b)) };
}

// rio largo (170 m) para o navio manobrar dentro da maquete quando chega ou sai
export const BASE = { x0: -232, x1: 232, z0: -170, z1: 290 };
export const WATER_Y = -4;
export const RIVERBED_Y = -15;
export const SOIL_Y = -24;

// portêineres Liebherr da Viau: bitola de 18,29 m, alcance de 48 m sobre o rio, 15,24 m para trás
export const RAIL_Z = [5, 23.3];
export const APRON = { z0: 0, z1: 44 };      // avental de ~41 m
export const SERVICE_Z = 14;                // faixa onde o caminhão para embaixo do guindaste

export const SHIP = { x: -18, zIn: -3, beam: 36, length: 250, deck: 9 };

// blocos do pátio, paralelos ao cais como na foto: 16 baias de 40 pés ao longo de x,
// faixa de caminhão + 6 fileiras em z, pilhas de até 5 (RTG "1 sobre 5")
export const BAY = 12.8, ROW = 2.7, TIER = 2.6;
export const BLOCK_COLS = [-220, 4];         // x inicial de cada coluna de blocos (corredor transversal no meio)
export const BLOCK_ROWS = [56, 96, 136];     // z do centro da faixa de caminhão de cada bloco
export const BAYS = 16, ROWS = 6, TIERS = 5;
export const blockX = (b, bay) => b.x0 + BAY * (bay + 0.5);
export const rowZ = (b, r) => b.lane + 4.5 + ROW * (r + 0.5);
export const BLOCKS = [];
BLOCK_ROWS.forEach((lane, j) => BLOCK_COLS.forEach((x0, i) => BLOCKS.push({ id: String.fromCharCode(65 + j) + (i + 1), x0, x1: x0 + BAY * BAYS, lane })));

// pistas internas (caminhos de serviço) e ligações: pontas do pátio e o corredor do meio
export const LANES_Z = [46, 86, 126, 162];
export const LINKS_X = [-227, -9, 218];   // longe das pernas dos RTG nas pontas dos blocos

// faixa interna entre o pátio e a ferrovia
// portaria na ponta nordeste, como a de verdade (entrada pela rue Viau, no extremo norte do terminal)
export const GATE = { x: 176, z0: 170, z1: 204, lanes: [160, 168, 176, 184, 192], exitX: 202 };
export const EMPTIES = { x0: -226, x1: -170, z0: 168, z1: 206 };
export const SHED = { x0: -138, x1: -82, z0: 170, z1: 200 };     // oficina (o grande prédio branco da foto)
export const ADMIN = { x0: -44, x1: -2, z0: 174, z1: 198 };
export const TOWER = { x: 22, z: 186 };
export const PARKING = { x0: 40, x1: 112, z0: 172, z1: 202 };
export const STS_X = [-92, -22, 48];

// ferrovia: 4 linhas do terminal (capacidade real de 70 vagões) + a linha do Port de Montréal, de ponta a ponta
export const RAIL_TRACKS = [214, 220, 226, 232];
export const MAINLINE_Z = 240;
export const TRAIN_TRACK = RAIL_TRACKS[1];
export const RAIL_END = BASE.x1;
export const FENCE_Z = 248;
export const ROAD_Z = [258, 266];            // rue Notre-Dame, dois sentidos
export const HOUSES_Z = 276.5;
