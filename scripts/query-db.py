import sys
import os
import sqlite3

def run_query(sql):
    db_path = os.path.join(os.path.dirname(__file__), "..", "data", "everleaf.sqlite")
    if not os.path.exists(db_path):
        print(f"Error: Database not found at {db_path}")
        return

    conn = sqlite3.connect(db_path)
    conn.row_factory = sqlite3.Row
    cur = conn.cursor()

    try:
        cur.execute(sql)
        if sql.strip().upper().startswith(("SELECT", "PRAGMA", "EXPLAIN")):
            rows = cur.fetchall()
            if not rows:
                print("No rows returned.")
                return
            cols = [d[0] for d in cur.description]
            col_widths = {c: max(len(c), max(len(str(r[c] if r[c] is not None else "NULL")) for r in rows)) for c in cols}
            header = " | ".join(c.ljust(col_widths[c]) for c in cols)
            sep = "-+-".join("-" * col_widths[c] for c in cols)
            print(header)
            print(sep)
            for r in rows:
                print(" | ".join(str(r[c] if r[c] is not None else "NULL").ljust(col_widths[c]) for c in cols))
            print(f"\n({len(rows)} row{'s' if len(rows) != 1 else ''})")
        else:
            conn.commit()
            print(f"Executed successfully. Rows affected: {cur.rowcount}")
    except Exception as e:
        print(f"SQL Error: {e}")
    finally:
        conn.close()

if __name__ == "__main__":
    if len(sys.argv) > 1:
        query = " ".join(sys.argv[1:])
    else:
        query = "SELECT count(*) AS total_trees FROM trees;"
    print(f"Query: {query}\n")
    run_query(query)
