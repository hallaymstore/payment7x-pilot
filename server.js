import { makeFactoryApp } from './entry.mjs';
const app=makeFactoryApp(process.env);
app.requestTimeout=15000;
app.headersTimeout=10000;
app.listen(Number(process.env.PORT??8788),'127.0.0.1');
