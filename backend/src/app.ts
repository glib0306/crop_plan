import * as cookieParser from 'cookie-parser';
import * as express from 'express';
import * as helmet from 'helmet';
import { HttpError } from './http';
import { csrfProtection, requireAuth, sessionMiddleware } from './middleware/auth';
import admin from './routes/admin';
import ai from './routes/ai';
import auth from './routes/auth';
import { allocations, crops } from './routes/crops';
import { greenhouses, hydroponics, soil, verticalFarms } from './routes/facilities';
import farms from './routes/farms';
import gis from './routes/gis';
import layouts from './routes/layouts';
import { organizations, users } from './routes/organizations';
import environment from './routes/environment';
import imports from './routes/imports';
import nutrientSolutions from './routes/nutrientSolutions';
import irrigationDesign from './routes/irrigationDesign';
import { aquaponics, branches, orchards, parcels, plots } from './routes/land';
import { intercropping, irrigation, rotation } from './routes/planning';
import { batches, climate, economics, harvest, inventory, nutrients, operations } from './routes/production';

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 'loopback'); // requests arrive through the local Next.js server
  app.use(helmet());
  app.use(express.json({ limit: '25mb' })); // GeoJSON imports can be large
  app.use(cookieParser());

  const api = express.Router();
  api.get('/health', (_req, res) => res.json({ status: 'ok', service: 'clis-api', time: new Date().toISOString() }));
  api.use(sessionMiddleware);
  api.use(csrfProtection);
  api.use('/auth', auth);
  api.use(requireAuth); // everything below needs a session
  api.use('/organizations', organizations);
  api.use('/users', users);
  api.use('/farms', farms);
  api.use('/gis', gis);
  api.use('/layouts', layouts);
  api.use('/crops', crops);
  api.use('/crop-allocations', allocations);
  api.use('/rotation-plans', rotation);
  api.use('/intercropping', intercropping);
  api.use('/greenhouses', greenhouses);
  api.use('/hydroponics', hydroponics);
  api.use('/vertical-farms', verticalFarms);
  api.use('/soil', soil);
  api.use('/irrigation', irrigationDesign);
  api.use('/irrigation', irrigation);
  api.use('/environment-records', environment);
  api.use('/imports', imports);
  api.use('/nutrient-solutions', nutrientSolutions);
  api.use('/branches', branches);
  api.use('/land-parcels', parcels);
  api.use('/plots', plots);
  api.use('/aquaponics', aquaponics);
  api.use('/orchards', orchards);
  api.use('/climate', climate);
  api.use('/nutrients', nutrients);
  api.use('/operations', operations);
  api.use('/harvest', harvest);
  api.use('/production-batches', batches);
  api.use('/inventory', inventory);
  api.use('/economics', economics);
  api.use('/ai', ai);
  api.use('/', admin);

  app.use('/api/v1', api);
  app.use((_req, _res, next) => next(new HttpError(404, 'not found')));
  app.use(errorHandler);
  return app;
}

/** Last error handler: known errors keep their status and message; database constraint errors get a plain explanation. */
// eslint-disable-next-line @typescript-eslint/no-unused-vars
export function errorHandler(err: any, _req: express.Request, res: express.Response, _next: express.NextFunction) {
  if (err instanceof HttpError) return res.status(err.status).json({ error: err.message, details: err.details });
  if (err && err.type === 'entity.parse.failed') return res.status(400).json({ error: 'invalid JSON body' });
  if (err && err.type === 'entity.too.large') return res.status(413).json({ error: 'request body too large' });
  // database constraint errors that no route turned into a message: explain them instead of a bare 500
  if (err && err.code === 'ER_DUP_ENTRY') return res.status(409).json({ error: 'a record with the same values already exists' });
  if (err && (err.code === 'ER_ROW_IS_REFERENCED_2' || err.code === 'ER_ROW_IS_REFERENCED')) return res.status(409).json({ error: 'this record is still used by other records; remove or change those first' });
  if (err && (err.code === 'ER_NO_REFERENCED_ROW_2' || err.code === 'ER_NO_REFERENCED_ROW')) return res.status(400).json({ error: 'a referenced record does not exist' });
  // eslint-disable-next-line no-console
  console.error('[api] unhandled error:', err);
  res.status(500).json({ error: 'internal server error' }); // never leak SQL or stack traces
}
