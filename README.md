
## How It Works - Simple Explanation

### 1. **Database Setup**
- Creates a MySQL table to store country data
- Handles updates when data refreshes

### 2. **Main Functions**
- **Refresh**: Fetches from 2 external APIs (countries + exchange rates)
- **Calculate GDP**: Uses formula: `population × random(1000–2000) ÷ exchange_rate`
- **Store Data**: Saves everything to database

### 3. **API Endpoints**
- `POST /refresh` → Get new data
- `GET /countries` → Read data with filters
- `GET /status` → Show counts
- `GET /image` → Generated summary image

### 4. **Error Handling**
- 400: Bad requests
- 404: Not found
- 503: External API failures
- 500: Server errors

## Quick Start Commands

```bash
# 1. Install
npm install

# 2. Create database in MySQL
mysql -u root -p -e "CREATE DATABASE country_currency_db;"

# 3. Update .env with your MySQL password
echo "DB_PASSWORD=your_password" >> .env

# 4. Run
npm start

# 5. Test in another terminal
curl -X POST http://localhost:3000/countries/refresh
curl http://localhost:3000/countries
