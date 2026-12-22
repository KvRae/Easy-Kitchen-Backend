FROM node:22-slim

WORKDIR /usr/src/app

# The source is not there yet, so skip the postinstall build
COPY package*.json ./
RUN npm ci --ignore-scripts

COPY . .
RUN npm run build

EXPOSE 3000

CMD [ "npm", "start" ]
