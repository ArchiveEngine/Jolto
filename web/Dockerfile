FROM python:3.12-alpine
# tzdata so screen-time limits and quiet hours use the family's local clock (TZ env)
RUN apk add --no-cache tzdata
WORKDIR /app
COPY server.py admin.py netpolicy.py /app/
COPY static /app/static
COPY parent /app/parent
ENV PYTHONUNBUFFERED=1
EXPOSE 8090 8091
CMD ["python", "/app/server.py"]
