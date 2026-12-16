FROM node:20-alpine
WORKDIR /app
COPY package.json ./
RUN npm install --omit=dev
COPY server.js data.example.json ./
COPY public ./public
COPY tools ./tools
EXPOSE 80
CMD ["node", "server.js"]
