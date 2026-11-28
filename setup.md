Restart backend server:

```
cd /Users/cindyzhang/Gatherwords
.venv/bin/python -m uvicorn server:app --host 0.0.0.0 --port 8000 --env-file .env
```

Have linq forward webhooks to local backend:

```
linq webhooks listen --forward-to http://localhost:8000/linq/webhook --events message.received
```
