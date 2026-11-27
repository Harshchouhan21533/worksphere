FROM python:3.13-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
WORKDIR /app
COPY services/analytics/pyproject.toml ./pyproject.toml
COPY services/analytics/worksphere_analytics ./worksphere_analytics
RUN pip install --no-cache-dir .
USER 10001:10001
EXPOSE 8000
CMD ["uvicorn", "worksphere_analytics.main:app", "--host", "0.0.0.0", "--port", "8000"]
