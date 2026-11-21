
from selenium import webdriver
from selenium.webdriver.common.by import By
from selenium.webdriver.support.ui import WebDriverWait
from selenium.common.exceptions import (
    StaleElementReferenceException,
    TimeoutException
)
import time

# Open Chrome
driver = webdriver.Chrome()
wait = WebDriverWait(driver, 20)

# Open Image Sorter
driver.get("http://127.0.0.1:3000/")

print("Image Sorter automation started.")

try:
    while True:
        try:
            # Wait until both buttons exist
            delete_button = wait.until(
                lambda d: d.find_element(
                    By.XPATH,
                    "//button[contains(., 'Delete duplicate')]"
                )
            )

            keep_button = driver.find_element(
                By.XPATH,
                "//button[contains(., 'Keep & stage')]"
            )

            # Check for duplicates
            if delete_button.is_enabled():

                print("\nDUPLICATE DETECTED!")
                print("Automation paused for manual review.")

                input("Resolve the duplicate, then press ENTER...")

                print("Resuming...")
                time.sleep(1)
                continue

            # Automatically keep and stage
            if keep_button.is_enabled():

                print("Clicking Keep & Stage...")
                keep_button.click()

                time.sleep(0.5)

            else:
                print("Keep & Stage unavailable. Waiting...")
                time.sleep(1)

        except StaleElementReferenceException:
            print("Page updated. Retrying...")
            time.sleep(0.5)

        except TimeoutException:
            print("Buttons not found yet. Retrying...")
            time.sleep(1)

except KeyboardInterrupt:
    print("\nAutomation stopped.")

finally:
    driver.quit()
